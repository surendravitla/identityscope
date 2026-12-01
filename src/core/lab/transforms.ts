/**
 * Offline transform engine: evaluates SailPoint ISC transform JSON locally,
 * following SailPoint's transform documentation, with a step-by-step trace.
 * Nothing is sent to ISC. Types that only ISC can evaluate (cloud rules,
 * uniqueness checks against a target system) end with an "only in ISC"
 * result instead of a guess.
 */
import { formatNamed, parseNamed } from './javadate.js';
import { RFC5646 } from './rfc5646.js';
import { Evaluator, javaRegex, javaReplacement, javaSplit, tools, UnsupportedError, type Ctx } from './velocity.js';

export type Value = string | number | boolean | null | Value[];

export interface LabAccount {
  source: string;
  sourceId?: string;
  /** Account ID (nativeIdentity) and name, for accountFilter. */
  nativeIdentity?: string;
  name?: string;
  created?: string;
  attributes: Record<string, unknown>;
}

export interface LabInput {
  /** Identity attributes (system names, e.g. firstname, lastname, email, uid). */
  identity?: Record<string, unknown>;
  /** The person's accounts with their attributes. */
  accounts?: LabAccount[];
  /** The manager's identity attributes, for getReferenceIdentityAttribute with uid "manager". */
  manager?: Record<string, unknown>;
  /** Other people by uid, for getReferenceIdentityAttribute. */
  people?: Record<string, Record<string, unknown>>;
  /** Implicit input: the source attribute value mapped in the identity profile. */
  implicit?: unknown;
  /** Previous value of the attribute ($oldValue). */
  oldValue?: unknown;
}

export interface TraceStep {
  depth: number;
  type: string;
  name?: string;
  input?: Value;
  output?: Value;
  note?: string;
  error?: string;
}

export interface EvalResult {
  value: Value;
  /** 'ok' | 'error' (ISC would fail too) | 'isc-only' (cannot be evaluated offline) | 'random' (differs every run) */
  status: 'ok' | 'error' | 'isc-only' | 'random';
  error?: string;
  trace: TraceStep[];
  /** Assumptions the engine made where SailPoint's documentation does not say. */
  assumptions: string[];
}

export class TransformError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'TransformError';
  }
}
class IscOnly extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'IscOnly';
  }
}

type Def = { type?: string; name?: string; id?: string; attributes?: Record<string, unknown> };
const isDef = (v: unknown): v is Def => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Def).type === 'string';
const RESERVED = new Set(['input', 'value', 'expression', 'positiveCondition', 'negativeCondition', 'values', 'table', 'regex', 'replacement', 'begin', 'beginOffset', 'end', 'endOffset', 'delimiter', 'index', 'throws', 'substring', 'length', 'padding', 'inputFormat', 'outputFormat', 'roundUp', 'firstDate', 'secondDate', 'operator', 'name', 'operation', 'numChars', 'uid', 'attributeName', 'sourceName', 'applicationId', 'applicationName', 'accountSortAttribute', 'accountSortDescending', 'accountReturnFirstLink', 'accountFilter', 'accountPropertyFilter', 'defaultRegion', 'format', 'separator', 'ignoreErrors', 'id', 'patterns', 'sourceCheck', 'includeNumbers', 'includeSpecialChars', 'requiresPeriodicRefresh', 'sourceId', 'type']);

function asString(v: Value): string | null {
  if (v === null) return null;
  if (Array.isArray(v)) return v.length ? asString(v[0]!) : null;
  return String(v);
}
function toValue(v: unknown): Value {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.map(toValue);
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  return JSON.stringify(v);
}

export class TransformEngine {
  private trace: TraceStep[] = [];
  private assumptions = new Set<string>();
  private random = false;
  private depth = 0;
  constructor(
    private transforms: Map<string, Def>,
    private now: Date = new Date(),
  ) {}

  static fromList(list: Def[], now?: Date): TransformEngine {
    const m = new Map<string, Def>();
    for (const t of list) {
      if (t.name) m.set(t.name, t);
      if (t.id) m.set(t.id, t);
    }
    return new TransformEngine(m, now);
  }

  run(def: unknown, input: LabInput = {}): EvalResult {
    this.trace = [];
    this.assumptions = new Set();
    this.random = false;
    this.depth = 0;
    try {
      const value = this.evalAny(def, input, input.implicit === undefined ? null : toValue(input.implicit));
      return { value, status: this.random ? 'random' : 'ok', trace: this.trace, assumptions: [...this.assumptions] };
    } catch (e) {
      const msg = (e as Error).message;
      if (e instanceof IscOnly || e instanceof UnsupportedError) return { value: null, status: 'isc-only', error: msg, trace: this.trace, assumptions: [...this.assumptions] };
      return { value: null, status: 'error', error: msg, trace: this.trace, assumptions: [...this.assumptions] };
    }
  }

  // ------------------------------------------------------------ plumbing

  private evalAny(v: unknown, ctx: LabInput, implicit: Value, vars: Ctx = {}): Value {
    if (isDef(v)) return this.evalDef(v, ctx, implicit);
    if (typeof v === 'string') return this.render(v, ctx, vars);
    return toValue(v);
  }
  private velocityCtx(ctx: LabInput, vars: Ctx): Ctx {
    const identityObj = ctx.identity ? { __attributes: ctx.identity, name: ctx.identity['uid'] ?? ctx.identity['name'], ...ctx.identity, getAttribute: (n: string) => ctx.identity?.[n] ?? null, getName: () => ctx.identity?.['uid'] ?? ctx.identity?.['name'] ?? null } : null;
    return { ...tools(this.now), ...(identityObj ? { identity: identityObj } : {}), oldValue: ctx.oldValue ?? null, ...vars };
  }
  private render(s: string, ctx: LabInput, vars: Ctx): string {
    return new Evaluator(this.velocityCtx(ctx, vars)).render(s);
  }
  /** The transform's input: explicit attributes.input if set, else the implicit input. */
  private inputOf(a: Record<string, unknown>, ctx: LabInput, implicit: Value): Value {
    // An absent or empty "input" means the implicit input (SailPoint's own examples use "input": "").
    if (a['input'] === undefined || a['input'] === null || a['input'] === '') return implicit;
    return this.evalAny(a['input'], ctx, implicit);
  }
  /** Dynamic variables: attributes that are not reserved names, evaluated first. */
  private variables(a: Record<string, unknown>, ctx: LabInput, implicit: Value, extraReserved: string[] = []): Ctx {
    const vars: Ctx = {};
    for (const [k, v] of Object.entries(a)) {
      if (RESERVED.has(k) || extraReserved.includes(k)) continue;
      const val = this.evalAny(v, ctx, implicit);
      vars[k] = val;
    }
    return vars;
  }

  private evalDef(def: Def, ctx: LabInput, implicit: Value): Value {
    const type = def.type!;
    const a = (def.attributes ?? {}) as Record<string, unknown>;
    const step: TraceStep = { depth: this.depth, type, name: def.name };
    this.trace.push(step);
    this.depth++;
    try {
      const out = this.apply(type, a, ctx, implicit, step);
      step.output = out;
      return out;
    } catch (e) {
      step.error = (e as Error).message;
      throw e;
    } finally {
      this.depth--;
    }
  }

  // ------------------------------------------------------------ types

  private apply(type: string, a: Record<string, unknown>, ctx: LabInput, implicit: Value, step: TraceStep): Value {
    const input = () => {
      const v = this.inputOf(a, ctx, implicit);
      step.input = v;
      return v;
    };
    const str = (k: string, vars: Ctx = {}) => (typeof a[k] === 'string' ? this.render(a[k] as string, ctx, vars) : a[k] === undefined || a[k] === null ? undefined : String(a[k]));
    const int = (k: string) => {
      const v = str(k);
      if (v === undefined) return undefined;
      const n = Number(v);
      if (!Number.isInteger(n)) throw new TransformError(`NumberFormatException: "${v}" is not a whole number (${k})`);
      return n;
    };
    switch (type) {
      case 'static': {
        const vars = this.variables(a, ctx, implicit);
        if (typeof a['value'] !== 'string') throw new TransformError('static: "value" is required');
        return this.render(a['value'] as string, ctx, vars);
      }
      case 'concat': {
        const vals = Array.isArray(a['values']) ? (a['values'] as unknown[]) : null;
        if (!vals) throw new TransformError('concat: "values" must be a list');
        let out = '';
        for (const v of vals) {
          const r = this.evalAny(v, ctx, implicit);
          if (r === null) this.assumptions.add('concat: a null value is left out (treated as empty)');
          out += r === null ? '' : asString(r) ?? '';
        }
        return out;
      }
      case 'join': {
        const vals = Array.isArray(a['values']) ? (a['values'] as unknown[]) : null;
        if (!vals) throw new TransformError('join: "values" must be a list');
        const sep = str('separator') ?? ',';
        const parts = vals.map((v) => this.evalAny(v, ctx, implicit)).filter((v) => {
          if (v === null) this.assumptions.add('join: null values are left out');
          return v !== null;
        });
        return parts.map((p) => asString(p)).join(sep);
      }
      case 'conditional': {
        const vars = this.variables(a, ctx, implicit);
        const exprRaw = a['expression'];
        if (typeof exprRaw !== 'string') throw new TransformError('IllegalArgumentException: conditional needs an "expression"');
        const expr = this.render(exprRaw, ctx, vars);
        const parts = expr.split(/\s+eq\s+/);
        if (parts.length !== 2) throw new TransformError(`IllegalArgumentException: the expression must be "ValueA eq ValueB", got "${expr}"`);
        const [x, y] = parts.map((p) => p.trim());
        step.note = `"${x}" eq "${y}"`;
        const pos = str('positiveCondition', vars);
        const neg = str('negativeCondition', vars);
        if (pos === undefined || neg === undefined) throw new TransformError('IllegalArgumentException: positiveCondition and negativeCondition are required');
        return x === y ? pos : neg;
      }
      case 'firstValid': {
        const vals = Array.isArray(a['values']) ? (a['values'] as unknown[]) : null;
        if (!vals) throw new TransformError('firstValid: "values" must be a list');
        const ignore = a['ignoreErrors'] === true || a['ignoreErrors'] === 'true';
        for (const [i, v] of vals.entries()) {
          try {
            const r = this.evalAny(v, ctx, implicit);
            if (r !== null) {
              step.note = `value ${i + 1} of ${vals.length} is the first that is not null`;
              return r;
            }
          } catch (e) {
            if (!ignore || e instanceof IscOnly || e instanceof UnsupportedError) throw e;
          }
        }
        step.note = 'every value was null';
        return null;
      }
      case 'lower':
      case 'upper':
      case 'trim':
      case 'base64Encode':
      case 'base64Decode':
      case 'decomposeDiacriticalMarks':
      case 'normalizeNames': {
        const v = asString(input());
        if (v === null) return null;
        if (type === 'lower') return v.toLowerCase();
        if (type === 'upper') return v.toUpperCase();
        if (type === 'trim') return v.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
        if (type === 'base64Encode') return Buffer.from(v, 'utf8').toString('base64');
        if (type === 'base64Decode') return Buffer.from(v, 'base64').toString('utf8');
        if (type === 'decomposeDiacriticalMarks') return v.normalize('NFKD').replace(/[̀-ͯ]/g, '');
        return normalizeName(v);
      }
      case 'lookup': {
        const table = a['table'] as Record<string, unknown> | undefined;
        if (!table || typeof table !== 'object') throw new TransformError('lookup: "table" is required');
        const v = asString(input());
        if (v !== null && Object.prototype.hasOwnProperty.call(table, v)) {
          step.note = `matched "${v}"`;
          return this.evalAny(table[v], ctx, implicit);
        }
        if (Object.prototype.hasOwnProperty.call(table, 'default')) {
          step.note = `no key "${v}": default`;
          return this.evalAny(table['default'], ctx, implicit);
        }
        throw new TransformError(`lookup: no key matches "${v}" and there is no default`);
      }
      case 'replace': {
        const v = asString(input());
        if (v === null) return null;
        const re = str('regex');
        if (re === undefined) throw new TransformError('replace: "regex" is required');
        return v.replace(javaRegex(re), javaReplacement(str('replacement') ?? ''));
      }
      case 'replaceAll': {
        let v = asString(input());
        if (v === null) return null;
        const table = (a['table'] ?? {}) as Record<string, unknown>;
        for (const [k, r] of Object.entries(table)) v = v.replace(javaRegex(k), javaReplacement(String(r ?? '')));
        return v;
      }
      case 'substring': {
        const v = asString(input());
        if (v === null) return null;
        const b0 = int('begin');
        if (b0 === undefined) throw new TransformError('substring: "begin" is required');
        const b = b0 === -1 ? 0 : b0 + (int('beginOffset') ?? 0);
        const e0 = int('end');
        const e = e0 === undefined || e0 === -1 ? v.length : e0 + (int('endOffset') ?? 0);
        if (b < 0 || e > v.length || b > e) throw new TransformError(`StringIndexOutOfBoundsException: begin ${b}, end ${e}, length ${v.length}`);
        return v.substring(b, e);
      }
      case 'split': {
        const v = asString(input());
        if (v === null) return null;
        const d = str('delimiter');
        const i = int('index');
        if (d === undefined || i === undefined) throw new TransformError('split: "delimiter" and "index" are required');
        const parts = javaSplit(v, d);
        step.note = `${parts.length} part${parts.length === 1 ? '' : 's'}`;
        if (i < 0 || i >= parts.length) {
          const throws = !(a['throws'] === false || a['throws'] === 'false');
          if (throws) throw new TransformError(`IndexOutOfBoundsException: index ${i}, ${parts.length} parts`);
          return null;
        }
        return parts[i]!;
      }
      case 'indexOf':
      case 'lastIndexOf': {
        const v = asString(input());
        if (v === null) return null;
        const sub = str('substring');
        if (sub === undefined) throw new TransformError(`${type}: "substring" is required`);
        return type === 'indexOf' ? v.indexOf(sub) : v.lastIndexOf(sub);
      }
      case 'leftPad':
      case 'rightPad': {
        const v = asString(input());
        if (v === null) return null;
        const len = int('length');
        if (len === undefined) throw new TransformError(`${type}: "length" is required`);
        const p = str('padding') ?? ' ';
        if (!p.length || v.length >= len) return v;
        const fill = p.repeat(Math.ceil((len - v.length) / p.length)).slice(0, len - v.length);
        return type === 'leftPad' ? fill + v : v + fill;
      }
      case 'dateFormat': {
        const v = asString(input());
        if (v === null) return null;
        const inF = str('inputFormat') ?? 'ISO8601';
        const outF = str('outputFormat') ?? 'ISO8601';
        const d = parseNamed(v, inF);
        if (!d) throw new TransformError(`ParseException: "${v}" does not match the input format ${inF}`);
        if (outF === 'ISO8601') this.assumptions.add('dateFormat ISO8601 output follows Java’s pattern yyyy-MM-dd\'T\'HH:mm:ss.SSSZ (time zone written as +0000)');
        return formatNamed(d, outF);
      }
      case 'dateMath': {
        const expr = str('expression');
        if (!expr) throw new TransformError('dateMath: "expression" is required');
        let rest = expr.trim();
        let d: Date;
        if (rest.startsWith('now')) {
          d = new Date(this.now);
          rest = rest.slice(3);
          step.note = 'from now';
        } else {
          const v = asString(input());
          if (v === null) return null;
          const p = parseNamed(v, 'ISO8601');
          if (!p) throw new TransformError(`dateMath: input "${v}" is not ISO 8601`);
          d = p;
        }
        d = dateMath(d, rest, a['roundUp'] === true || a['roundUp'] === 'true');
        return formatNamed(d, "yyyy-MM-dd'T'HH:mm");
      }
      case 'dateCompare': {
        const get = (k: string) => {
          const raw = a[k];
          const v = typeof raw === 'string' && raw.trim().toLowerCase() === 'now' ? this.now.toISOString() : asString(this.evalAny(raw, ctx, implicit));
          if (v === null) throw new TransformError(`dateCompare: ${k} is null`);
          const d = v.toLowerCase() === 'now' ? this.now : parseNamed(v, 'ISO8601');
          if (!d) throw new TransformError(`dateCompare: ${k} "${v}" is not ISO 8601`);
          return d.getTime();
        };
        const x = get('firstDate');
        const y = get('secondDate');
        const op = String(a['operator'] ?? '').toUpperCase();
        const r = op === 'LT' ? x < y : op === 'LTE' ? x <= y : op === 'GT' ? x > y : op === 'GTE' ? x >= y : null;
        if (r === null) throw new TransformError(`dateCompare: operator must be LT, LTE, GT or GTE, got "${a['operator']}"`);
        step.note = `${new Date(x).toISOString()} ${op} ${new Date(y).toISOString()}: ${r}`;
        const out = str(r ? 'positiveCondition' : 'negativeCondition');
        if (out === undefined) throw new TransformError('dateCompare: positiveCondition and negativeCondition are required');
        return out;
      }
      case 'reference': {
        const id = str('id');
        const ref = id ? this.transforms.get(id) : undefined;
        if (!ref) throw new TransformError(`reference: no transform named "${id}" (load the tenant's transforms or add it to the lab)`);
        step.note = `uses "${ref.name ?? id}"`;
        const inner = a['input'] !== undefined ? this.evalAny(a['input'], ctx, implicit) : implicit;
        step.input = inner;
        return this.evalDef(ref, ctx, inner);
      }
      case 'identityAttribute': {
        const n = str('name');
        if (!n) throw new TransformError('identityAttribute: "name" is required');
        if (!ctx.identity) throw new IscOnly('identityAttribute needs the identity’s attributes (add them as test input)');
        return toValue(ctx.identity[n]);
      }
      case 'accountAttribute':
        return this.accountAttribute(a, ctx, step);
      case 'displayName': {
        const id = ctx.identity ?? {};
        const first = asString(toValue(id['preferredName'])) ?? asString(toValue(id['firstname']));
        const last = asString(toValue(id['lastname']));
        if (first === null && last === null) return null;
        return [first, last].filter(Boolean).join(' ');
      }
      case 'e164phone':
        return e164(asString(input()), str('defaultRegion') ?? 'US', (m) => this.assumptions.add(m));
      case 'iso3166':
        return iso3166(asString(input()), str('format') ?? 'alpha2');
      case 'rfc5646': {
        const v = asString(input());
        if (v === null) return null;
        return RFC5646[v] ?? RFC5646[v.toUpperCase()] ?? Object.entries(RFC5646).find(([k]) => k.toLowerCase() === v.toLowerCase())?.[1] ?? null;
      }
      case 'randomAlphaNumeric':
      case 'randomNumeric':
      case 'uuid': {
        this.random = true;
        if (type === 'uuid') return crypto.randomUUID();
        const len = int('length') ?? (type === 'randomNumeric' ? 10 : 32);
        if (len < 1 || len > 450) throw new TransformError(`${type}: length must be 1 to 450`);
        const chars = type === 'randomNumeric' ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        return Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
      }
      case 'rule': {
        const name = str('name');
        if (name === 'Cloud Services Deployment Utility') return this.utility(a, ctx, implicit, step);
        throw new IscOnly(`rule "${name}" is custom code that runs only in ISC`);
      }
      case 'usernameGenerator': {
        const vars = this.variables(a, ctx, implicit);
        const patterns = Array.isArray(a['patterns']) ? (a['patterns'] as unknown[]) : [];
        if (!patterns.length) throw new TransformError('usernameGenerator: "patterns" is required');
        const first = this.render(String(patterns[0]), ctx, { ...vars, uniqueCounter: '' });
        step.note = 'first candidate; ISC checks uniqueness and may pick a later pattern';
        throw new IscOnly(`uniqueness is checked only in ISC; the first candidate would be "${first}"`);
      }
      default:
        throw new IscOnly(`transform type "${type}" is not available offline`);
    }
  }

  private utility(a: Record<string, unknown>, ctx: LabInput, implicit: Value, step: TraceStep): Value {
    const op = String(a['operation'] ?? '');
    if (op === 'getEndOfString') {
      const v = asString(this.inputOf(a, ctx, implicit));
      step.input = v;
      if (v === null) return null;
      const n = Number(this.render(String(a['numChars'] ?? ''), ctx, {}));
      if (!Number.isInteger(n)) throw new TransformError('getEndOfString: numChars must be a whole number');
      return n > v.length ? null : v.slice(v.length - n);
    }
    if (op === 'getReferenceIdentityAttribute') {
      const uid = this.render(String(a['uid'] ?? ''), ctx, {});
      const attr = String(a['attributeName'] ?? '');
      const who = uid === 'manager' ? ctx.manager : ctx.people?.[uid];
      if (!who) throw new IscOnly(`needs the attributes of ${uid === 'manager' ? 'the manager' : `"${uid}"`} (add them as test input)`);
      return toValue(who[attr]);
    }
    if (op === 'generateRandomString') {
      this.random = true;
      const len = Number(a['length'] ?? 0);
      if (!Number.isInteger(len) || len < 1 || len > 450) throw new TransformError('generateRandomString: length must be 1 to 450');
      let chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      if (String(a['includeNumbers']) === 'true') chars += '0123456789';
      if (String(a['includeSpecialChars']) === 'true') chars += '!@#$%&*()+<>?';
      return Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    }
    throw new IscOnly(`Cloud Services Deployment Utility operation "${op}" is not available offline`);
  }

  private accountAttribute(a: Record<string, unknown>, ctx: LabInput, step: TraceStep): Value {
    const attr = String(a['attributeName'] ?? '');
    if (!attr) throw new TransformError('accountAttribute: "attributeName" is required');
    const src = (a['sourceName'] ?? a['applicationName']) as string | undefined;
    const srcId = (a['applicationId'] ?? a['sourceId']) as string | undefined;
    if (!ctx.accounts) throw new IscOnly('accountAttribute needs the identity’s accounts (add them as test input)');
    const clean = (s: string) => s.replace(/\s*\[source\]$/i, '');
    let list = ctx.accounts.filter((x) => (srcId && x.sourceId === srcId) || (src !== undefined && clean(x.source) === clean(String(src))));
    if (a['accountFilter']) list = list.filter((x) => matchFilter(String(a['accountFilter']), { nativeIdentity: x.nativeIdentity, displayName: x.name, ...x.attributes }));
    if (a['accountPropertyFilter']) list = list.filter((x) => matchFilter(String(a['accountPropertyFilter']), x.attributes));
    const sortBy = String(a['accountSortAttribute'] ?? 'created');
    const desc = a['accountSortDescending'] === true || a['accountSortDescending'] === 'true';
    list = [...list].sort((x, y) => {
      const xv = sortBy === 'created' ? x.created ?? '' : String(x.attributes[sortBy] ?? '');
      const yv = sortBy === 'created' ? y.created ?? '' : String(y.attributes[sortBy] ?? '');
      return (xv < yv ? -1 : xv > yv ? 1 : 0) * (desc ? -1 : 1);
    });
    step.note = `${list.length} matching account${list.length === 1 ? '' : 's'} on ${src ?? srcId}`;
    if (!list.length) return null;
    if (a['accountReturnFirstLink'] === true || a['accountReturnFirstLink'] === 'true') return toValue(list[0]!.attributes[attr]);
    for (const x of list) {
      const v = x.attributes[attr];
      if (v !== null && v !== undefined) return toValue(v);
    }
    return null;
  }
}

// ------------------------------------------------------------ helpers

const UNIT: Record<string, true> = { y: true, M: true, w: true, d: true, h: true, m: true, s: true };
export function dateMath(start: Date, expr: string, roundUp: boolean): Date {
  const d = new Date(start);
  let i = 0;
  while (i < expr.length) {
    const op = expr[i];
    if (op === '+' || op === '-') {
      const m = /^(\d+)([yMwdhms])/.exec(expr.slice(i + 1));
      if (!m) throw new TransformError(`dateMath: cannot read "${expr.slice(i)}"`);
      const n = Number(m[1]) * (op === '-' ? -1 : 1);
      add(d, m[2]!, n);
      i += 1 + m[0].length;
    } else if (op === '/') {
      const u = expr[i + 1];
      if (!u || !UNIT[u]) throw new TransformError(`dateMath: cannot read "${expr.slice(i)}"`);
      if (u === 'w') throw new TransformError('dateMath: rounding by week is not supported');
      truncate(d, u);
      if (roundUp) add(d, u, 1); // documented: truncate, then add one unit
      i += 2;
    } else throw new TransformError(`dateMath: cannot read "${expr.slice(i)}"`);
  }
  return d;
}
function add(d: Date, u: string, n: number) {
  if (u === 'y' || u === 'M') {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    if (u === 'y') d.setUTCFullYear(d.getUTCFullYear() + n);
    else d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last)); // Java Calendar keeps the day within the month
    return;
  }
  const ms = { w: 604_800_000, d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[u]!;
  d.setTime(d.getTime() + n * ms);
}
function truncate(d: Date, u: string) {
  if (u === 's') d.setUTCMilliseconds(0);
  if (u === 'm') d.setUTCSeconds(0, 0);
  if (u === 'h') d.setUTCMinutes(0, 0, 0);
  if (u === 'd') d.setUTCHours(0, 0, 0, 0);
  if (u === 'M') {
    d.setUTCDate(1);
    d.setUTCHours(0, 0, 0, 0);
  }
  if (u === 'y') {
    d.setUTCMonth(0, 1);
    d.setUTCHours(0, 0, 0, 0);
  }
}

/** sailpoint.object.Filter subset: (a == "x"), (a != "x"), a.startsWith("x"), a.containsAll({"x"}), &&, ||, !. */
export function matchFilter(expr: string, attrs: Record<string, unknown>): boolean {
  let s = expr.trim();
  const strip = (x: string) => {
    x = x.trim();
    while (x.startsWith('(') && x.endsWith(')') && balanced(x.slice(1, -1))) x = x.slice(1, -1).trim();
    return x;
  };
  s = strip(s);
  const top = splitTop(s, '||');
  if (top.length > 1) return top.some((p) => matchFilter(p, attrs));
  const all = splitTop(s, '&&');
  if (all.length > 1) return all.every((p) => matchFilter(p, attrs));
  if (s.startsWith('!')) return !matchFilter(s.slice(1), attrs);
  let m = /^([\w.]+)\s*(==|!=)\s*(?:"([^"]*)"|'([^']*)'|(true|false|null|-?\d+))$/i.exec(s);
  if (m) {
    const v = attrs[m[1]!];
    const want = m[3] ?? m[4] ?? m[5]!;
    const eq = want === 'null' ? v === null || v === undefined : Array.isArray(v) ? v.map(String).includes(want) : String(v) === want;
    return m[2] === '==' ? eq : !eq;
  }
  m = /^([\w]+)\.(startsWith|endsWith|contains)\(\s*"([^"]*)"\s*\)$/i.exec(s);
  if (m) {
    const v = String(attrs[m[1]!] ?? '');
    return m[2] === 'startsWith' ? v.startsWith(m[3]!) : m[2] === 'endsWith' ? v.endsWith(m[3]!) : v.includes(m[3]!);
  }
  m = /^([\w]+)\.containsAll\(\s*\{([^}]*)\}\s*\)$/i.exec(s);
  if (m) {
    const v = attrs[m[1]!];
    const have = Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)];
    const want = [...m[2]!.matchAll(/"([^"]*)"/g)].map((x) => x[1]!);
    return want.every((w) => have.includes(w));
  }
  throw new IscOnly(`account filter "${expr}" is not available offline`);
}
function balanced(s: string): boolean {
  let d = 0;
  for (const c of s) {
    if (c === '(') d++;
    if (c === ')') d--;
    if (d < 0) return false;
  }
  return d === 0;
}
function splitTop(s: string, op: string): string[] {
  const out: string[] = [];
  let d = 0;
  let q = false;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"') q = !q;
    if (!q && c === '(') d++;
    if (!q && c === ')') d--;
    if (!q && d === 0 && s.startsWith(op, i)) {
      out.push(cur);
      cur = '';
      i += op.length - 1;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const SMALL = new Set(['von', 'del', 'of', 'de', 'la', 'y']);
/** nameNormalizer, following the documented rules. */
export function normalizeName(v: string): string {
  return v
    .split(/(\s+|-|')/)
    .map((part) => {
      if (/^(\s+|-|')$/.test(part) || !part) return part;
      const low = part.toLowerCase();
      if (SMALL.has(low)) return low;
      if (/^(i{1,3}|iv|v|vi{1,3}|ix|x)$/i.test(part)) return part.toUpperCase();
      if (/^mc./i.test(part)) return 'Mc' + part[2]!.toUpperCase() + part.slice(3).toLowerCase();
      if (/^mac.{3,}/i.test(part)) return 'Mac' + part[3]!.toUpperCase() + part.slice(4).toLowerCase();
      return part[0]!.toUpperCase() + part.slice(1).toLowerCase();
    })
    .join('');
}

/** E.164 for numbers in the North American plan; other regions need ISC (libphonenumber). */
function e164(v: string | null, region: string, note: (m: string) => void): Value {
  if (v === null) return null;
  const trimmed = v.trim();
  const digits = trimmed.replace(/[^\d]/g, '');
  if (trimmed.startsWith('+')) {
    note('e164phone: numbers already starting with + are only checked for length offline');
    return digits.length >= 8 && digits.length <= 15 ? '+' + digits : null;
  }
  if (region === 'US' || region === 'CA') {
    if (digits.length === 10 && /^[2-9]\d{2}[2-9]/.test(digits)) return '+1' + digits;
    if (digits.length === 11 && digits.startsWith('1') && /^1[2-9]\d{2}[2-9]/.test(digits)) return '+' + digits;
    return null;
  }
  throw new IscOnly(`e164phone for region ${region} needs ISC’s phone number library`);
}

function iso3166(v: string | null, format: string): Value {
  if (v === null) return null;
  if (format !== 'alpha2') throw new IscOnly(`iso3166 with format "${format}" is not available offline`);
  const t = v.trim();
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  if (/^[A-Za-z]{2}$/.test(t)) {
    const up = t.toUpperCase();
    try {
      return names.of(up) && names.of(up) !== up ? up : null;
    } catch {
      return null;
    }
  }
  if (/^[A-Za-z]{3}$|^\d{3}$/.test(t)) throw new IscOnly('three-letter and numeric country codes are converted only in ISC');
  for (let a = 65; a <= 90; a++)
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      try {
        if (names.of(code)?.toLowerCase() === t.toLowerCase()) return code;
      } catch {
        /* not a region */
      }
    }
  throw new IscOnly(`"${t}" is not an English country name; native names are converted only in ISC`);
}
