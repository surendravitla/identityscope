/**
 * JSONPath as ISC workflows use it: $.a.b, $['a b'], [0], [-1], [*], .*, [1:3],
 * ..key, filters [?(@.x == "v")] with == != < > <= >= && || and existence
 * [?(@.x)], plus a trailing .length(). A path with a wildcard, slice, filter or
 * recursive part returns a list; otherwise a single value (or undefined).
 */
export class JsonPathError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'JsonPathError';
  }
}

type Seg = { k: 'key'; v: string } | { k: 'idx'; v: number } | { k: 'all' } | { k: 'slice'; a?: number; b?: number } | { k: 'filter'; v: string } | { k: 'deep'; v: string | null } | { k: 'union'; v: (string | number)[] };

function parse(path: string): { segs: Seg[]; length: boolean } {
  let p = path.trim();
  let length = false;
  if (p.endsWith('.length()')) {
    length = true;
    p = p.slice(0, -'.length()'.length);
  }
  if (!p.startsWith('$')) throw new JsonPathError(`a JSONPath starts with $: ${path}`);
  const segs: Seg[] = [];
  let i = 1;
  while (i < p.length) {
    if (p.startsWith('..', i)) {
      i += 2;
      const m = /^([A-Za-z0-9_$-]+|\*)/.exec(p.slice(i));
      if (m) {
        segs.push({ k: 'deep', v: m[1] === '*' ? null : m[1]! });
        i += m[0].length;
      } else segs.push({ k: 'deep', v: null });
      continue;
    }
    if (p[i] === '.') {
      i++;
      if (p[i] === '*') {
        segs.push({ k: 'all' });
        i++;
        continue;
      }
      const m = /^[^.[\]]+/.exec(p.slice(i));
      if (!m) throw new JsonPathError(`cannot read "${path}" at ${i}`);
      segs.push({ k: 'key', v: m[0] });
      i += m[0].length;
      continue;
    }
    if (p[i] === '[') {
      const close = findClose(p, i);
      if (close < 0) throw new JsonPathError(`missing ] in "${path}"`);
      const inner = p.slice(i + 1, close).trim();
      i = close + 1;
      if (inner === '*') segs.push({ k: 'all' });
      else if (inner.startsWith('?')) segs.push({ k: 'filter', v: inner.slice(1).trim().replace(/^\(/, '').replace(/\)$/, '') });
      else if (/^-?\d+$/.test(inner)) segs.push({ k: 'idx', v: Number(inner) });
      else if (/^-?\d*:-?\d*$/.test(inner)) {
        const [a, b] = inner.split(':');
        segs.push({ k: 'slice', a: a ? Number(a) : undefined, b: b ? Number(b) : undefined });
      } else if (inner.includes(',')) segs.push({ k: 'union', v: inner.split(',').map((x) => unquote(x.trim())) });
      else segs.push({ k: 'key', v: String(unquote(inner)) });
      continue;
    }
    throw new JsonPathError(`cannot read "${path}" at ${i}`);
  }
  return { segs, length };
}
function findClose(s: string, open: number): number {
  let depth = 0;
  let q: string | null = null;
  for (let k = open; k < s.length; k++) {
    const c = s[k];
    if (q) {
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}
function unquote(x: string): string | number {
  if ((x.startsWith("'") && x.endsWith("'")) || (x.startsWith('"') && x.endsWith('"'))) return x.slice(1, -1);
  return /^-?\d+$/.test(x) ? Number(x) : x;
}

function children(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v as Record<string, unknown>);
  return [];
}
function deep(v: unknown, key: string | null, out: unknown[]) {
  if (v && typeof v === 'object') {
    if (key === null) out.push(...children(v));
    else if (!Array.isArray(v) && key in (v as object)) out.push((v as Record<string, unknown>)[key]);
    for (const c of children(v)) deep(c, key, out);
  }
}

function filterValue(expr: string, item: unknown, root: unknown): unknown {
  const e = expr.trim();
  if (e.startsWith('@')) {
    const r = evaluate('$' + e.slice(1), item);
    return r;
  }
  if (e.startsWith('$')) return evaluate(e, root);
  if ((e.startsWith("'") && e.endsWith("'")) || (e.startsWith('"') && e.endsWith('"'))) return e.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
  if (e === 'true' || e === 'false') return e === 'true';
  if (e === 'null') return null;
  throw new JsonPathError(`cannot read "${e}" in a filter`);
}
function test(expr: string, item: unknown, root: unknown): boolean {
  const or = splitTop(expr, '||');
  if (or.length > 1) return or.some((x) => test(x, item, root));
  const and = splitTop(expr, '&&');
  if (and.length > 1) return and.every((x) => test(x, item, root));
  let e = expr.trim();
  if (e.startsWith('(') && e.endsWith(')')) e = e.slice(1, -1);
  if (e.startsWith('!')) return !test(e.slice(1), item, root);
  const m = /^(.+?)\s*(==|!=|<=|>=|<|>|=~)\s*(.+)$/.exec(e);
  if (!m) {
    const v = filterValue(e, item, root);
    return v !== undefined && v !== null && v !== false;
  }
  const a = filterValue(m[1]!, item, root);
  const b = m[2] === '=~' ? m[3]!.trim() : filterValue(m[3]!, item, root);
  switch (m[2]) {
    case '==':
      return a === b || (a !== undefined && b !== undefined && a !== null && b !== null && String(a) === String(b) && typeof a === typeof b);
    case '!=':
      return !(a === b || (a !== undefined && b !== undefined && a !== null && b !== null && String(a) === String(b) && typeof a === typeof b));
    case '<':
      return Number(a) < Number(b);
    case '>':
      return Number(a) > Number(b);
    case '<=':
      return Number(a) <= Number(b);
    case '>=':
      return Number(a) >= Number(b);
    default: {
      const re = /^\/(.*)\/([a-z]*)$/.exec(String(b));
      return re ? new RegExp(re[1]!, re[2]).test(String(a)) : false;
    }
  }
}
function splitTop(s: string, op: string): string[] {
  const out: string[] = [];
  let d = 0;
  let q: string | null = null;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      cur += c;
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    if (c === '(' || c === '[') d++;
    if (c === ')' || c === ']') d--;
    if (d === 0 && s.startsWith(op, i)) {
      out.push(cur);
      cur = '';
      i += op.length - 1;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.filter((x) => x.trim());
}

/** Evaluates a JSONPath against data. */
export function evaluate(path: string, data: unknown): unknown {
  const { segs, length } = parse(path);
  let nodes: unknown[] = [data];
  let multi = false;
  for (const s of segs) {
    const next: unknown[] = [];
    for (const n of nodes) {
      if (n === undefined || n === null) continue;
      switch (s.k) {
        case 'key':
          if (n && typeof n === 'object' && !Array.isArray(n) && s.v in (n as object)) next.push((n as Record<string, unknown>)[s.v]);
          else if (Array.isArray(n) && multi) for (const x of n) if (x && typeof x === 'object' && s.v in x) next.push((x as Record<string, unknown>)[s.v]);
          break;
        case 'idx':
          if (Array.isArray(n)) {
            const i = s.v < 0 ? n.length + s.v : s.v;
            if (i >= 0 && i < n.length) next.push(n[i]);
          }
          break;
        case 'all':
          next.push(...children(n));
          break;
        case 'slice':
          if (Array.isArray(n)) next.push(...n.slice(s.a ?? 0, s.b ?? n.length));
          break;
        case 'union':
          for (const k of s.v) {
            if (typeof k === 'number' && Array.isArray(n)) next.push(n[k < 0 ? n.length + k : k]);
            else if (n && typeof n === 'object') next.push((n as Record<string, unknown>)[String(k)]);
          }
          break;
        case 'filter':
          for (const c of Array.isArray(n) ? n : [n]) if (test(s.v, c, data)) next.push(c);
          break;
        case 'deep':
          deep(n, s.v, next);
          break;
      }
    }
    if (s.k !== 'key' && s.k !== 'idx') multi = true;
    nodes = next;
  }
  const value = multi ? nodes : nodes[0];
  if (length) {
    if (Array.isArray(value)) return value.length;
    if (typeof value === 'string') return value.length;
    if (value && typeof value === 'object') return Object.keys(value).length;
    return undefined;
  }
  return value;
}
