import type { Cell, ColumnFormat } from './types.js';

/**
 * Reads a dotted path. When an intermediate value is a list, the rest of the
 * path is applied to every element and the results are flattened, so
 * `identity.accounts.source.name` returns the source name of every account.
 */
export function getPath(root: unknown, path: string): unknown {
  if (path === '' || path === '.') return root;
  const parts = splitPath(path);
  return walk(root, parts, 0);
}

function walk(value: unknown, parts: string[], index: number): unknown {
  if (index === parts.length) return value;
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const v = walk(item, parts, index);
      if (Array.isArray(v)) out.push(...v);
      else if (v !== undefined && v !== null) out.push(v);
    }
    return out;
  }
  if (typeof value !== 'object') return undefined;
  const key = parts[index]!;
  return walk((value as Record<string, unknown>)[key], parts, index + 1);
}

/** Splits on dots, allowing `attributes["employee.type"]` for keys containing dots. */
export function splitPath(path: string): string[] {
  const parts: string[] = [];
  const re = /([^.[\]]+)|\["([^"]*)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path)) !== null) parts.push(m[1] ?? m[2] ?? '');
  return parts;
}

export function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/** Converts ISC values (ISO strings, epoch millis) to a Date, or null. */
export function toDate(v: unknown): Date | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  // Active Directory keeps dates such as lastLogonTimestamp as the number of 100-nanosecond steps
  // since 1601 (a 17 or 18 digit number). Zero and the largest value mean "never".
  if ((typeof v === 'number' && v > 1e16) || (typeof v === 'string' && /^\d{16,19}$/.test(v.trim()))) {
    const n = Number(v);
    if (n >= 9.2e18) return null;
    const d = new Date(n / 1e4 - 11_644_473_600_000);
    const y = d.getUTCFullYear();
    return isNaN(d.getTime()) || y < 1970 || y > 2200 ? null : d;
  }
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string' && v.trim() !== '') {
    if (/^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{10,13}$/.test(v)) {
      const d = /^\d+$/.test(v) ? new Date(Number(v.length === 10 ? Number(v) * 1000 : v)) : new Date(v);
      return isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

function scalarText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // References in ISC look like { id, name, type }; show the name.
    for (const k of ['displayName', 'name', 'text', 'message', 'value', 'id']) {
      if (typeof o[k] === 'string' && o[k] !== '') return o[k] as string;
    }
    return JSON.stringify(v);
  }
  return String(v);
}

/** Formats a raw value for one output cell. */
export function formatCell(v: unknown, format: ColumnFormat = 'text', fallback?: string): Cell {
  let out: Cell;
  switch (format) {
    case 'count':
      out = Array.isArray(v) ? v.length : isEmpty(v) ? 0 : 1;
      break;
    case 'number': {
      const n = typeof v === 'number' ? v : Number(Array.isArray(v) ? v[0] : v);
      out = isEmpty(v) || Number.isNaN(n) ? null : n;
      break;
    }
    case 'boolean': {
      const b = Array.isArray(v) ? v[0] : v;
      out = isEmpty(b) ? null : b === true || b === 'true' || b === 1 ? true : b === false || b === 'false' || b === 0 ? false : Boolean(b);
      break;
    }
    case 'date':
    case 'datetime': {
      const values = Array.isArray(v) ? v : [v];
      const texts = values
        .map((x) => toDate(x))
        .filter((d): d is Date => d !== null)
        .map((d) => (format === 'date' ? d.toISOString().slice(0, 10) : d.toISOString().replace('T', ' ').slice(0, 19) + 'Z'));
      out = texts.length === 0 ? null : texts.join('; ');
      break;
    }
    case 'daysAgo': {
      // Whole days from that date until today; the most recent one when there are several.
      const dates = (Array.isArray(v) ? v : [v]).map((x) => toDate(x)).filter((d): d is Date => d !== null);
      out = dates.length === 0 ? null : Math.max(0, Math.floor((Date.now() - Math.max(...dates.map((d) => d.getTime()))) / 86_400_000));
      break;
    }
    case 'json':
      out = v === undefined ? null : JSON.stringify(v);
      break;
    case 'list':
    case 'text':
    default:
      if (Array.isArray(v)) {
        const texts = [...new Set(v.map(scalarText).filter((t) => t !== ''))];
        out = texts.length === 0 ? null : texts.join('; ');
      } else {
        const t = scalarText(v);
        out = t === '' ? null : t;
      }
  }
  if ((out === null || out === '') && fallback !== undefined) return fallback;
  return out;
}

/** Turns `account.source.name` into `Account source name` for default column labels. */
export function labelFor(field: string): string {
  const parts = splitPath(field);
  const words = parts
    .flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_-]+/))
    .filter((w) => w !== '' && w !== 'attributes');
  const text = words.join(' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
