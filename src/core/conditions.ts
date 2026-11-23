import { getPath, isEmpty, toDate } from './fields.js';
import type { Comparison, Condition, Operator } from './types.js';

export const OPERATORS: { op: Operator; label: string; needsValue: boolean }[] = [
  { op: 'eq', label: 'equals', needsValue: true },
  { op: 'ne', label: 'does not equal', needsValue: true },
  { op: 'in', label: 'is one of', needsValue: true },
  { op: 'notIn', label: 'is none of', needsValue: true },
  { op: 'contains', label: 'contains', needsValue: true },
  { op: 'notContains', label: 'does not contain', needsValue: true },
  { op: 'startsWith', label: 'starts with', needsValue: true },
  { op: 'endsWith', label: 'ends with', needsValue: true },
  { op: 'matches', label: 'matches pattern', needsValue: true },
  { op: 'exists', label: 'has a value', needsValue: false },
  { op: 'missing', label: 'is empty', needsValue: false },
  { op: 'isTrue', label: 'is true', needsValue: false },
  { op: 'isFalse', label: 'is false', needsValue: false },
  { op: 'gt', label: 'greater than', needsValue: true },
  { op: 'gte', label: 'at least', needsValue: true },
  { op: 'lt', label: 'less than', needsValue: true },
  { op: 'lte', label: 'at most', needsValue: true },
  { op: 'olderThanDays', label: 'older than (days)', needsValue: true },
  { op: 'newerThanDays', label: 'within the last (days)', needsValue: true },
];

const OPS = new Set(OPERATORS.map((o) => o.op));

export function isComparison(c: Condition): c is Comparison {
  return typeof (c as Comparison).field === 'string';
}

/** Returns a list of problems; empty when the condition is well formed. */
export function validateCondition(c: unknown, path: string): string[] {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return [`${path}: must be an object`];
  const o = c as Record<string, unknown>;
  if ('all' in o || 'any' in o) {
    const key = 'all' in o ? 'all' : 'any';
    const list = o[key];
    if (!Array.isArray(list) || list.length === 0) return [`${path}.${key}: must be a non-empty list`];
    return list.flatMap((x, i) => validateCondition(x, `${path}.${key}[${i}]`));
  }
  if ('not' in o) return validateCondition(o['not'], `${path}.not`);
  const errors: string[] = [];
  if (typeof o['field'] !== 'string' || o['field'] === '') errors.push(`${path}.field: required`);
  if (typeof o['op'] !== 'string' || !OPS.has(o['op'] as Operator)) {
    errors.push(`${path}.op: must be one of ${[...OPS].join(', ')}`);
  } else {
    const spec = OPERATORS.find((x) => x.op === o['op'])!;
    if (spec.needsValue && !('value' in o)) errors.push(`${path}.value: required for "${o['op']}"`);
    if ((o['op'] === 'in' || o['op'] === 'notIn') && 'value' in o && !Array.isArray(o['value']) && typeof o['value'] !== 'string') {
      errors.push(`${path}.value: must be a list for "${o['op']}"`);
    }
    if (o['op'] === 'matches' && typeof o['value'] === 'string') {
      try {
        new RegExp(o['value']);
      } catch {
        errors.push(`${path}.value: invalid regular expression`);
      }
    }
  }
  return errors;
}

export function compileCondition(c: Condition, now: Date = new Date()): (row: unknown) => boolean {
  if ('all' in c) {
    const parts = c.all.map((x) => compileCondition(x, now));
    return (row) => parts.every((p) => p(row));
  }
  if ('any' in c) {
    const parts = c.any.map((x) => compileCondition(x, now));
    return (row) => parts.some((p) => p(row));
  }
  if ('not' in c) {
    const inner = compileCondition(c.not, now);
    return (row) => !inner(row);
  }
  return compileComparison(c, now);
}

function norm(v: unknown, ignoreCase: boolean): unknown {
  if (typeof v === 'string') return ignoreCase ? v.toLowerCase() : v;
  return v;
}

function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return v.split(',').map((s) => s.trim()).filter((s) => s !== '');
  return [v];
}

function looseEqual(a: unknown, b: unknown, ignoreCase: boolean): boolean {
  if (typeof a === 'boolean' || typeof b === 'boolean') return String(a).toLowerCase() === String(b).toLowerCase();
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (a !== null && typeof a === 'object' && !Array.isArray(a)) {
    // References compare by id or name.
    const o = a as Record<string, unknown>;
    return [o['id'], o['name'], o['displayName']].some((x) => x !== undefined && looseEqual(x, b, ignoreCase));
  }
  return norm(a, ignoreCase) === norm(b, ignoreCase);
}

function compare(a: unknown, b: unknown): number | null {
  const da = toDate(a);
  const db = toDate(b);
  if (da && db && typeof a !== 'number') return da.getTime() - db.getTime();
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && a !== '' && b !== '' && a !== null && b !== null) return na - nb;
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b);
  return null;
}

function compileComparison(c: Comparison, now: Date): (row: unknown) => boolean {
  const ignoreCase = c.ignoreCase !== false;
  const field = c.field;
  const value = c.value;
  // A list value (for example all accounts' source names) matches when any element matches,
  // except for the negative operators, which require that no element matches.
  const anyOf = (row: unknown, test: (x: unknown) => boolean): boolean => {
    const v = getPath(row, field);
    if (Array.isArray(v)) return v.some(test);
    return test(v);
  };
  const noneOf = (row: unknown, test: (x: unknown) => boolean): boolean => {
    const v = getPath(row, field);
    if (Array.isArray(v)) return !v.some(test);
    return !test(v);
  };
  switch (c.op) {
    case 'eq':
      return (row) => anyOf(row, (x) => looseEqual(x, value, ignoreCase));
    case 'ne':
      return (row) => noneOf(row, (x) => looseEqual(x, value, ignoreCase));
    case 'in': {
      const list = asList(value);
      return (row) => anyOf(row, (x) => list.some((y) => looseEqual(x, y, ignoreCase)));
    }
    case 'notIn': {
      const list = asList(value);
      return (row) => noneOf(row, (x) => list.some((y) => looseEqual(x, y, ignoreCase)));
    }
    case 'contains':
    case 'notContains': {
      const needle = String(norm(String(value), ignoreCase));
      const test = (x: unknown) => typeof x === 'string' && String(norm(x, ignoreCase)).includes(needle);
      return c.op === 'contains' ? (row) => anyOf(row, test) : (row) => noneOf(row, test);
    }
    case 'startsWith': {
      const needle = String(norm(String(value), ignoreCase));
      return (row) => anyOf(row, (x) => typeof x === 'string' && String(norm(x, ignoreCase)).startsWith(needle));
    }
    case 'endsWith': {
      const needle = String(norm(String(value), ignoreCase));
      return (row) => anyOf(row, (x) => typeof x === 'string' && String(norm(x, ignoreCase)).endsWith(needle));
    }
    case 'matches': {
      const re = new RegExp(String(value), ignoreCase ? 'i' : '');
      return (row) => anyOf(row, (x) => x !== null && x !== undefined && re.test(String(x)));
    }
    case 'exists':
      return (row) => !isEmpty(getPath(row, field));
    case 'missing':
      return (row) => isEmpty(getPath(row, field));
    case 'isTrue':
      return (row) => anyOf(row, (x) => x === true || x === 'true');
    case 'isFalse':
      return (row) => noneOf(row, (x) => x === true || x === 'true');
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const op = c.op;
      return (row) =>
        anyOf(row, (x) => {
          if (isEmpty(x)) return false;
          const r = compare(x, value);
          if (r === null) return false;
          return op === 'gt' ? r > 0 : op === 'gte' ? r >= 0 : op === 'lt' ? r < 0 : r <= 0;
        });
    }
    case 'olderThanDays':
    case 'newerThanDays': {
      const limit = now.getTime() - Number(value) * 86_400_000;
      const older = c.op === 'olderThanDays';
      return (row) =>
        anyOf(row, (x) => {
          const d = toDate(x);
          if (!d) return false;
          return older ? d.getTime() < limit : d.getTime() >= limit;
        });
    }
  }
}
