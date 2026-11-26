/**
 * A subset of the Apache Velocity Template Language, as ISC transforms use it:
 * references ($a, ${a}, $!a, $a.b, $a.method(args), $a[0]), #set, #if/#elseif/#else/#end,
 * comments, Java String methods, and the tools ISC puts in every transform's context
 * ($__dateTool, $__mathTool, $__numberTool, $__esc). Follows Velocity 2 defaults: an
 * undefined reference renders as its own text ($!ref renders nothing), and #if treats
 * null, false, empty strings and empty lists as false.
 *
 * Anything this subset cannot do (#foreach, #macro, ...) raises an UnsupportedError so the
 * lab can say "only ISC can evaluate this" instead of guessing.
 */
import { formatJavaDate, parseJavaDate } from './javadate.js';

export class UnsupportedError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'UnsupportedError';
  }
}
export class TemplateError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'TemplateError';
  }
}

export type Ctx = Record<string, unknown>;
const UNDEF = Symbol('undefined');
type Val = unknown | typeof UNDEF;

// ---------------------------------------------------------------- tools

const javaDate = (v: unknown): Date | null => (v instanceof Date ? v : typeof v === 'number' ? new Date(v) : null);
function num(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
}
/** Velocity tools as documented for ISC transforms (GMT, en_US). */
export function tools(now: Date): Ctx {
  const dateTool = {
    __tool: 'date',
    date: now,
    getDate: () => now,
    getSystemTime: () => now.getTime(),
    getSystemDate: () => now,
    format: (a: unknown, b?: unknown) => {
      // format(date) | format(pattern, date)
      if (b === undefined) return javaDate(a) ? formatJavaDate(javaDate(a)!, "yyyy-MM-dd'T'HH:mm:ss.SSSZ") : null;
      const d = javaDate(b) ?? (typeof b === 'string' ? parseIsoLoose(b) : null);
      return d ? formatJavaDate(d, String(a)) : null;
    },
    toDate: (a: unknown, b?: unknown) => (b === undefined ? (typeof a === 'string' ? parseIsoLoose(a) : javaDate(a)) : typeof b === 'string' ? parseJavaDate(b, String(a)) : javaDate(b)),
    getYear: (d?: unknown) => (javaDate(d) ?? now).getUTCFullYear(),
    getMonth: (d?: unknown) => (javaDate(d) ?? now).getUTCMonth(),
    getDay: (d?: unknown) => (javaDate(d) ?? now).getUTCDate(),
  };
  const mathTool = {
    __tool: 'math',
    add: (...xs: unknown[]) => arith(xs, (a, b) => a + b),
    sub: (...xs: unknown[]) => arith(xs, (a, b) => a - b),
    mul: (...xs: unknown[]) => arith(xs, (a, b) => a * b),
    div: (...xs: unknown[]) => arith(xs, (a, b) => a / b, true),
    mod: (a: unknown, b: unknown) => arith([a, b], (x, y) => x % y),
    max: (...xs: unknown[]) => arith(xs, (a, b) => Math.max(a, b)),
    min: (...xs: unknown[]) => arith(xs, (a, b) => Math.min(a, b)),
    abs: (a: unknown) => (num(a) === null ? null : Math.abs(num(a)!)),
    ceil: (a: unknown) => (num(a) === null ? null : Math.ceil(num(a)!)),
    floor: (a: unknown) => (num(a) === null ? null : Math.floor(num(a)!)),
    round: (a: unknown) => (num(a) === null ? null : Math.round(num(a)!)),
    roundTo: (d: unknown, a: unknown) => (num(a) === null || num(d) === null ? null : Number(num(a)!.toFixed(num(d)!))),
    toNumber: (a: unknown) => num(a),
    toInteger: (a: unknown) => (num(a) === null ? null : Math.trunc(num(a)!)),
    getRandom: () => Math.random(),
  };
  const numberTool = {
    __tool: 'number',
    format: (pattern: unknown, value: unknown) => formatNumber(String(pattern), num(value)),
    toNumber: (a: unknown) => num(a),
    integer: (a: unknown) => (num(a) === null ? null : String(Math.trunc(num(a)!))),
  };
  const esc = {
    __tool: 'esc',
    url: (s: unknown) => (s === null || s === undefined ? null : encodeURIComponent(String(s)).replace(/%20/g, '+').replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())),
    html: (s: unknown) => (s === null || s === undefined ? null : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')),
    xml: (s: unknown) => (s === null || s === undefined ? null : String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')),
    javascript: (s: unknown) => (s === null || s === undefined ? null : JSON.stringify(String(s)).slice(1, -1).replace(/'/g, "\\'")),
    java: (s: unknown) => (s === null || s === undefined ? null : JSON.stringify(String(s)).slice(1, -1)),
  };
  return { __dateTool: dateTool, __mathTool: mathTool, __numberTool: numberTool, __esc: esc };
}
function arith(xs: unknown[], f: (a: number, b: number) => number, div = false): number | null {
  const ns = xs.map(num);
  if (ns.some((n) => n === null) || !ns.length) return null;
  if (div && ns.slice(1).some((n) => n === 0)) return null;
  const r = (ns as number[]).reduce(f);
  const allInt = (ns as number[]).every(Number.isInteger) && !div;
  return allInt ? Math.trunc(r) : r;
}
/** java.text.DecimalFormat subset: 0, #, grouping, decimals, and the named "integer"/"currency"/"percent". */
export function formatNumber(pattern: string, n: number | null): string | null {
  if (n === null) return null;
  if (pattern === 'integer') return String(Math.round(n));
  if (pattern === 'number') return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
  if (pattern === 'currency') return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  if (pattern === 'percent') return Math.round(n * 100) + '%';
  const [ip, fp = ''] = pattern.split('.');
  const minInt = (ip!.match(/0/g) ?? []).length;
  const minFrac = (fp.match(/0/g) ?? []).length;
  const maxFrac = fp.replace(/[^0#]/g, '').length;
  const grouping = ip!.includes(',');
  const s = Math.abs(n).toFixed(maxFrac);
  let [i, f = ''] = s.split('.');
  while (f.length > minFrac && f.endsWith('0')) f = f.slice(0, -1);
  i = i!.padStart(minInt, '0');
  if (grouping) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '-' : '') + i + (f ? '.' + f : '');
}
export function parseIsoLoose(s: string): Date | null {
  const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? new Date(t) : null;
}

// ---------------------------------------------------------------- Java String methods

function javaRegex(re: string, global = true): RegExp {
  let flags = global ? 'g' : '';
  let src = re;
  const m = /^\(\?([imsx]+)\)/.exec(src);
  if (m) {
    src = src.slice(m[0].length);
    if (m[1]!.includes('i')) flags += 'i';
    if (m[1]!.includes('s')) flags += 's';
    if (m[1]!.includes('m')) flags += 'm';
  }
  src = src.replace(/\\p\{InCombiningDiacriticalMarks\}/g, '\\u0300-\\u036f').replace(/\\p\{Alpha\}/g, 'A-Za-z').replace(/\\p\{Punct\}/g, '!-\\/:-@\\[-`{-~');
  if (/\\[pP]\{/.test(src)) flags += 'u';
  if (/\(\?[<]?[=!]?[a-zA-Z]/.test(src) && !/\(\?<[a-zA-Z]/.test(src)) throw new UnsupportedError(`regular expression feature not available offline: ${re}`);
  return new RegExp(src, flags);
}
export { javaRegex };
/** Java replacement strings use $1 and \\$; JavaScript uses $1 and $$. */
export const javaReplacement = (r: string) => r.replace(/\\\$/g, '$$$$').replace(/\\\\/g, '\\');
/** java.lang.String.split: regex delimiter, trailing empty strings removed. */
export function javaSplit(s: string, delim: string): string[] {
  const single = delim.length === 1 && !'.$|()[{^?*+\\'.includes(delim);
  const parts = single ? s.split(delim) : s.split(javaRegex(delim, false).global ? javaRegex(delim) : new RegExp(javaRegex(delim, false).source, javaRegex(delim, false).flags));
  if (parts.length > 1 && parts[0] === '' && !single) {
    // Java removes a leading empty string only for a zero-width match at the start.
    const re = javaRegex(delim, false);
    const m = re.exec(s);
    if (m && m.index === 0 && m[0] === '') parts.shift();
  }
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  if (parts.length === 1 && parts[0] === '' && s === '') return [''];
  return parts;
}

function stringMethod(s: string, name: string, args: unknown[]): Val {
  const a = args;
  const str = (i: number) => (a[i] === null || a[i] === undefined ? 'null' : String(a[i]));
  const int = (i: number) => {
    const n = num(a[i]);
    if (n === null) throw new TemplateError(`${name}: argument ${i + 1} is not a number`);
    return Math.trunc(n);
  };
  switch (name) {
    case 'length':
      return s.length;
    case 'toLowerCase':
      return s.toLowerCase();
    case 'toUpperCase':
      return s.toUpperCase();
    case 'trim':
      return s.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
    case 'strip':
      return s.trim();
    case 'isEmpty':
      return s.length === 0;
    case 'isBlank':
      return s.trim().length === 0;
    case 'substring': {
      const b = int(0);
      const e = a.length > 1 ? int(1) : s.length;
      if (b < 0 || e > s.length || b > e) throw new TemplateError(`StringIndexOutOfBoundsException: begin ${b}, end ${e}, length ${s.length}`);
      return s.substring(b, e);
    }
    case 'charAt': {
      const i = int(0);
      if (i < 0 || i >= s.length) throw new TemplateError(`StringIndexOutOfBoundsException: index ${i}, length ${s.length}`);
      return s.charAt(i);
    }
    case 'indexOf':
      return a.length > 1 ? s.indexOf(str(0), int(1)) : s.indexOf(str(0));
    case 'lastIndexOf':
      return s.lastIndexOf(str(0));
    case 'contains':
      return s.includes(str(0));
    case 'startsWith':
      return s.startsWith(str(0));
    case 'endsWith':
      return s.endsWith(str(0));
    case 'equals':
      return a[0] !== null && a[0] !== undefined && s === String(a[0]);
    case 'equalsIgnoreCase':
      return a[0] !== null && a[0] !== undefined && s.toLowerCase() === String(a[0]).toLowerCase();
    case 'concat':
      return s + str(0);
    case 'replace':
      return s.split(str(0)).join(str(1));
    case 'replaceAll':
      return s.replace(javaRegex(str(0)), javaReplacement(str(1)));
    case 'replaceFirst':
      return s.replace(javaRegex(str(0), false), javaReplacement(str(1)));
    case 'matches':
      return new RegExp(`^(?:${javaRegex(str(0), false).source})$`, javaRegex(str(0), false).flags).test(s);
    case 'split':
      return javaSplit(s, str(0));
    case 'toString':
      return s;
    case 'hashCode':
      return [...s].reduce((h, c) => (Math.imul(31, h) + c.charCodeAt(0)) | 0, 0);
    case 'compareTo':
      return s < str(0) ? -1 : s > str(0) ? 1 : 0;
    default:
      throw new UnsupportedError(`String.${name}() is not available offline`);
  }
}

function callMethod(target: unknown, name: string, args: unknown[]): Val {
  if (target === null || target === undefined) return UNDEF;
  if (typeof target === 'string') return stringMethod(target, name, args);
  if (Array.isArray(target)) {
    switch (name) {
      case 'size':
        return target.length;
      case 'get': {
        const i = num(args[0]);
        if (i === null || i < 0 || i >= target.length) throw new TemplateError(`IndexOutOfBoundsException: ${args[0]}`);
        return target[i];
      }
      case 'isEmpty':
        return target.length === 0;
      case 'contains':
        return target.some((x) => String(x) === String(args[0]));
      case 'toString':
        return `[${target.join(', ')}]`;
      default:
        throw new UnsupportedError(`List.${name}() is not available offline`);
    }
  }
  if (typeof target === 'number') {
    if (name === 'toString') return String(target);
    if (name === 'intValue') return Math.trunc(target);
    throw new UnsupportedError(`Number.${name}() is not available offline`);
  }
  if (typeof target === 'object') {
    const o = target as Record<string, unknown>;
    const f = o[name];
    if (typeof f === 'function') return (f as (...x: unknown[]) => unknown)(...args);
    if (name === 'get' && args.length === 1) return o[String(args[0])] ?? null;
    if (name === 'getAttribute' && args.length === 1 && o['__attributes']) return (o['__attributes'] as Record<string, unknown>)[String(args[0])] ?? null;
    if (/^get[A-Z]/.test(name) && !args.length) {
      const p = name[3]!.toLowerCase() + name.slice(4);
      if (p in o) return o[p];
    }
    if (/^is[A-Z]/.test(name) && !args.length) {
      const p = name[2]!.toLowerCase() + name.slice(3);
      if (p in o) return o[p];
    }
    throw new UnsupportedError(`.${name}() on ${o['__tool'] ? '$__' + o['__tool'] + 'Tool' : 'this object'} is not available offline`);
  }
  if (typeof target === 'boolean' && name === 'toString') return String(target);
  throw new UnsupportedError(`.${name}() is not available offline`);
}
function property(target: unknown, name: string): Val {
  if (target === null || target === undefined) return UNDEF;
  if (typeof target === 'object' && !Array.isArray(target)) {
    const o = target as Record<string, unknown>;
    if (name in o && typeof o[name] !== 'function') return o[name];
    const getter = 'get' + name[0]!.toUpperCase() + name.slice(1);
    if (typeof o[getter] === 'function') return (o[getter] as () => unknown)();
    if (o['__attributes'] && name in (o['__attributes'] as object)) return (o['__attributes'] as Record<string, unknown>)[name];
    return UNDEF;
  }
  if (typeof target === 'string' && (name === 'length' || name === 'empty')) return name === 'length' ? UNDEF : target.length === 0;
  if (Array.isArray(target) && name === 'size') return UNDEF;
  return UNDEF;
}

// ---------------------------------------------------------------- expressions

type Tok = { t: 'str' | 'istr' | 'num' | 'ref' | 'op' | 'word' | 'lp' | 'rp' | 'lb' | 'rb' | 'comma'; v: string };

function lexExpr(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && src[j + 1] === c) {
          s += c;
          j += 2;
          continue;
        }
        s += src[j];
        j++;
      }
      if (j >= src.length) throw new TemplateError('unclosed string');
      out.push({ t: c === '"' ? 'istr' : 'str', v: s });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(src[i + 1] ?? '') && (!out.length || ['op', 'lp', 'comma', 'lb'].includes(out[out.length - 1]!.t)))) {
      const m = /^-?[0-9]+(\.[0-9]+)?/.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0] });
      i += m[0].length;
      continue;
    }
    if (c === '$') {
      const r = readRef(src, i);
      if (!r) throw new TemplateError(`bad reference at "${src.slice(i, i + 10)}"`);
      out.push({ t: 'ref', v: src.slice(i, r.end) });
      i = r.end;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('<>!+-*/%='.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '(') out.push({ t: 'lp', v: c });
    else if (c === ')') out.push({ t: 'rp', v: c });
    else if (c === '[') out.push({ t: 'lb', v: c });
    else if (c === ']') out.push({ t: 'rb', v: c });
    else if (c === ',') out.push({ t: 'comma', v: c });
    else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'word', v: m[0] });
      i += m[0].length;
      continue;
    } else if (c === '.' && src[i + 1] === '.') {
      out.push({ t: 'op', v: '..' });
      i += 2;
      continue;
    } else throw new TemplateError(`unexpected "${c}"`);
    i++;
  }
  return out;
}

const WORD_OPS: Record<string, string> = { eq: '==', ne: '!=', lt: '<', gt: '>', le: '<=', ge: '>=', and: '&&', or: '||', not: '!' };

class ExprParser {
  private p = 0;
  constructor(
    private toks: Tok[],
    private ev: Evaluator,
  ) {}
  done() {
    return this.p >= this.toks.length;
  }
  private peek() {
    const t = this.toks[this.p];
    return t && t.t === 'word' && WORD_OPS[t.v] ? { t: 'op' as const, v: WORD_OPS[t.v]! } : t;
  }
  private next() {
    const t = this.peek();
    this.p++;
    return t;
  }
  parse(): unknown {
    const v = this.or();
    return v === UNDEF ? null : v;
  }
  private or(): Val {
    let a = this.and();
    while (this.peek()?.v === '||') {
      this.next();
      const b = this.and();
      a = truthy(a) || truthy(b);
    }
    return a;
  }
  private and(): Val {
    let a = this.cmp();
    while (this.peek()?.v === '&&') {
      this.next();
      const b = this.cmp();
      a = truthy(a) && truthy(b);
    }
    return a;
  }
  private cmp(): Val {
    const a = this.add();
    const op = this.peek();
    if (op && op.t === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(op.v)) {
      this.next();
      const b = this.add();
      return compare(op.v, a, b);
    }
    return a;
  }
  private add(): Val {
    let a = this.mul();
    while (this.peek()?.t === 'op' && ['+', '-'].includes(this.peek()!.v)) {
      const op = this.next()!.v;
      const b = this.mul();
      if (op === '+' && (typeof a === 'string' || typeof b === 'string') && (num(a) === null || num(b) === null)) a = String(a === UNDEF ? '' : a) + String(b === UNDEF ? '' : b);
      else a = arith([a, b], op === '+' ? (x, y) => x + y : (x, y) => x - y);
    }
    return a;
  }
  private mul(): Val {
    let a = this.unary();
    while (this.peek()?.t === 'op' && ['*', '/', '%'].includes(this.peek()!.v)) {
      const op = this.next()!.v;
      const b = this.unary();
      a = op === '*' ? arith([a, b], (x, y) => x * y) : op === '%' ? arith([a, b], (x, y) => x % y) : num(a) !== null && num(b) !== null && Number.isInteger(num(a)) && Number.isInteger(num(b)) && num(b) !== 0 ? Math.trunc(num(a)! / num(b)!) : arith([a, b], (x, y) => x / y, true);
    }
    return a;
  }
  private unary(): Val {
    if (this.peek()?.v === '!') {
      this.next();
      return !truthy(this.unary());
    }
    return this.primary();
  }
  private primary(): Val {
    const t = this.next();
    if (!t) throw new TemplateError('expression ends too early');
    if (t.t === 'str') return t.v;
    if (t.t === 'istr') return this.ev.render(t.v);
    if (t.t === 'num') return Number(t.v);
    if (t.t === 'word') {
      if (t.v === 'true') return true;
      if (t.v === 'false') return false;
      if (t.v === 'null') return null;
      throw new TemplateError(`unknown word "${t.v}"`);
    }
    if (t.t === 'ref') return this.ev.refValue(t.v);
    if (t.t === 'lp') {
      const v = this.or();
      if (this.next()?.t !== 'rp') throw new TemplateError('missing )');
      return v;
    }
    if (t.t === 'lb') {
      const items: unknown[] = [];
      if (this.peek()?.t === 'rb') {
        this.next();
        return items;
      }
      const first = this.or();
      if (this.peek()?.v === '..') {
        this.next();
        const last = this.or();
        if (this.next()?.t !== 'rb') throw new TemplateError('missing ]');
        const out: number[] = [];
        const a = num(first)!;
        const b = num(last)!;
        for (let i = a; a <= b ? i <= b : i >= b; a <= b ? i++ : i--) out.push(i);
        return out;
      }
      items.push(first);
      while (this.peek()?.t === 'comma') {
        this.next();
        items.push(this.or());
      }
      if (this.next()?.t !== 'rb') throw new TemplateError('missing ]');
      return items;
    }
    throw new TemplateError(`unexpected "${t.v}"`);
  }
}
function truthy(v: Val): boolean {
  if (v === UNDEF || v === null || v === undefined || v === false) return false;
  if (v === '' || (Array.isArray(v) && v.length === 0)) return false;
  return true;
}
function compare(op: string, a: Val, b: Val): boolean {
  const A = a === UNDEF ? null : a;
  const B = b === UNDEF ? null : b;
  if (op === '==' || op === '!=') {
    let eq: boolean;
    if (A === null || B === null) eq = A === B;
    else if (typeof A === 'number' && typeof B === 'number') eq = A === B;
    else if (typeof A === typeof B) eq = A === B || String(A) === String(B);
    else eq = String(A) === String(B); // Velocity compares toString() of different types
    return op === '==' ? eq : !eq;
  }
  const x = num(A);
  const y = num(B);
  if (x === null || y === null) {
    if (typeof A === 'string' && typeof B === 'string') {
      const c = A < B ? -1 : A > B ? 1 : 0;
      return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
    }
    return false;
  }
  return op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
}

// ---------------------------------------------------------------- references

/** Finds the end of a reference starting at src[i] === '$'. */
function readRef(src: string, i: number): { end: number; quiet: boolean; formal: boolean } | null {
  let j = i + 1;
  let quiet = false;
  if (src[j] === '!') {
    quiet = true;
    j++;
  }
  let formal = false;
  if (src[j] === '{') {
    formal = true;
    j++;
  }
  if (!/[A-Za-z_]/.test(src[j] ?? '')) return null;
  j++;
  while (/[A-Za-z0-9_-]/.test(src[j] ?? '')) {
    if (src[j] === '-' && !/[A-Za-z0-9_]/.test(src[j + 1] ?? '')) break;
    j++;
  }
  // .prop, .method(args), [index]
  for (;;) {
    if (src[j] === '.' && /[A-Za-z_]/.test(src[j + 1] ?? '')) {
      let k = j + 1;
      while (/[A-Za-z0-9_]/.test(src[k] ?? '')) k++;
      if (src[k] === '(') {
        const close = matchParen(src, k);
        if (close < 0) return null;
        k = close + 1;
      }
      j = k;
      continue;
    }
    if (src[j] === '[') {
      const close = src.indexOf(']', j);
      if (close < 0) return null;
      j = close + 1;
      continue;
    }
    break;
  }
  if (formal) {
    if (src[j] !== '}') return null;
    j++;
  }
  return { end: j, quiet, formal };
}
function matchParen(src: string, open: number): number {
  let depth = 0;
  let q: string | null = null;
  for (let k = open; k < src.length; k++) {
    const c = src[k];
    if (q) {
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q: string | null = null;
  let cur = '';
  for (const c of s) {
    if (q) {
      cur += c;
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- template

type Node = { k: 'text'; v: string } | { k: 'ref'; src: string; quiet: boolean } | { k: 'set'; name: string; expr: string } | { k: 'if'; branches: { cond: string | null; body: Node[] }[] };

function parseTemplate(src: string): Node[] {
  // Velocity 2 "lines" space gobbling: a line holding only a directive loses its indentation and newline.
  src = src.replace(/^[ \t]*(#\{?(?:set|if|elseif)\b[^\n]*\)|#\{?(?:else|end)\}?)[ \t]*\r?\n/gm, '$1');
  src = src.replace(/#\*[\s\S]*?\*#/g, '').replace(/##[^\n]*/g, '');
  const root: Node[] = [];
  const stack: { node: Extract<Node, { k: 'if' }>; body: Node[] }[] = [];
  const cur = () => (stack.length ? stack[stack.length - 1]!.body : root);
  let i = 0;
  let text = '';
  const flush = () => {
    if (text) cur().push({ k: 'text', v: text });
    text = '';
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === '\\' && (src[i + 1] === '$' || src[i + 1] === '#')) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (c === '$') {
      const r = readRef(src, i);
      if (r) {
        flush();
        cur().push({ k: 'ref', src: src.slice(i, r.end), quiet: r.quiet });
        i = r.end;
        continue;
      }
    }
    if (c === '#') {
      const m = /^#\{?([a-zA-Z]+)\}?/.exec(src.slice(i));
      const name = m?.[1];
      if (name === 'set' || name === 'if' || name === 'elseif') {
        const open = src.indexOf('(', i);
        const close = open < 0 ? -1 : matchParen(src, open);
        if (close < 0) throw new TemplateError(`#${name} without matching )`);
        const inner = src.slice(open + 1, close);
        flush();
        if (name === 'set') {
          const eq = inner.indexOf('=');
          const lhs = inner.slice(0, eq).trim();
          if (!/^\$!?\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(lhs)) throw new UnsupportedError(`#set of "${lhs}" is not available offline`);
          cur().push({ k: 'set', name: lhs.replace(/[${}!]/g, ''), expr: inner.slice(eq + 1) });
        } else if (name === 'if') {
          const node: Extract<Node, { k: 'if' }> = { k: 'if', branches: [{ cond: inner, body: [] }] };
          cur().push(node);
          stack.push({ node, body: node.branches[0]!.body });
        } else {
          const top = stack[stack.length - 1];
          if (!top) throw new TemplateError('#elseif without #if');
          const b = { cond: inner, body: [] as Node[] };
          top.node.branches.push(b);
          top.body = b.body;
        }
        i = close + 1;
        continue;
      }
      if (name === 'else' || name === 'end') {
        flush();
        const top = stack[stack.length - 1];
        if (!top) throw new TemplateError(`#${name} without #if`);
        if (name === 'else') {
          const b = { cond: null, body: [] as Node[] };
          top.node.branches.push(b);
          top.body = b.body;
        } else stack.pop();
        i += m![0].length;
        continue;
      }
      if (name && ['foreach', 'macro', 'parse', 'include', 'evaluate', 'define', 'break', 'stop'].includes(name)) throw new UnsupportedError(`#${name} is not available offline`);
    }
    text += c;
    i++;
  }
  flush();
  if (stack.length) throw new TemplateError('#if without #end');
  return root;
}

export class Evaluator {
  constructor(public ctx: Ctx) {}
  /** Renders a template string. */
  render(src: string): string {
    if (!src.includes('$') && !src.includes('#')) return src;
    return this.run(parseTemplate(src));
  }
  private run(nodes: Node[]): string {
    let out = '';
    for (const n of nodes) {
      if (n.k === 'text') out += n.v;
      else if (n.k === 'ref') {
        const v = this.refValue(n.src);
        out += v === UNDEF || v === null || v === undefined ? (n.quiet ? '' : n.src) : show(v);
      } else if (n.k === 'set') {
        const v = this.expr(n.expr);
        this.ctx[n.name] = v;
      } else {
        for (const b of n.branches) {
          if (b.cond === null || truthy(this.exprRaw(b.cond))) {
            out += this.run(b.body);
            break;
          }
        }
      }
    }
    return out;
  }
  expr(src: string): unknown {
    const p = new ExprParser(lexExpr(src), this);
    const v = p.parse();
    if (!p.done()) throw new TemplateError(`could not read "${src.trim()}"`);
    return v;
  }
  private exprRaw(src: string): Val {
    const p = new ExprParser(lexExpr(src), this);
    const v = p.parse();
    if (!p.done()) throw new TemplateError(`could not read "${src.trim()}"`);
    return v === null ? null : v;
  }
  /** Value of a reference like $a.b.c(1)[0]; UNDEF when it does not resolve. */
  refValue(ref: string): Val {
    let s = ref.slice(1);
    if (s.startsWith('!')) s = s.slice(1);
    if (s.startsWith('{')) s = s.slice(1, -1);
    const head = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(s)![0];
    let v: Val = head in this.ctx ? this.ctx[head] : UNDEF;
    let i = head.length;
    while (i < s.length) {
      if (v === UNDEF) return UNDEF;
      if (s[i] === '.') {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i + 1))!;
        const name = m[0];
        let k = i + 1 + name.length;
        if (s[k] === '(') {
          const close = matchParen(s, k);
          const args = splitArgs(s.slice(k + 1, close)).map((a) => this.expr(a));
          v = callMethod(v, name, args);
          k = close + 1;
        } else v = property(v, name);
        i = k;
      } else if (s[i] === '[') {
        const close = s.indexOf(']', i);
        const idx = this.expr(s.slice(i + 1, close));
        if (Array.isArray(v)) {
          const n = num(idx);
          if (n === null || n < 0 || n >= v.length) throw new TemplateError(`IndexOutOfBoundsException: ${idx}`);
          v = v[n];
        } else if (v && typeof v === 'object') v = (v as Record<string, unknown>)[String(idx)] ?? UNDEF;
        else v = UNDEF;
        i = close + 1;
      } else break;
    }
    return v;
  }
}
function show(v: unknown): string {
  if (v instanceof Date) return formatJavaDate(v, 'EEE MMM dd HH:mm:ss zzz yyyy');
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (typeof v === 'object' && v) return (v as { __tool?: string }).__tool ? `org.apache.velocity.tools.generic.${(v as { __tool: string }).__tool}` : JSON.stringify(v);
  return String(v);
}

/** Renders one template with variables (plus the ISC tools). */
export function renderTemplate(src: string, vars: Ctx, now = new Date()): string {
  return new Evaluator({ ...tools(now), ...vars }).render(src);
}
