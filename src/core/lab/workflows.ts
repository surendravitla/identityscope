/**
 * Offline workflow simulator. Walks an ISC workflow definition with a trigger
 * input: evaluates JSONPath, comparisons, Define Variable and loops locally,
 * and shows what every action WOULD do, without calling ISC or any other
 * system. Action results are mocks: empty, typed in by you, or taken from a
 * real past execution (replay).
 */
import { evaluate, JsonPathError } from './jsonpath.js';

export interface SimStep {
  depth: number;
  step: string;
  kind: 'action' | 'choice' | 'variable' | 'loop' | 'end' | 'unknown';
  actionId?: string;
  /** The step's attributes with JSONPath and {{ }} resolved. */
  resolved?: unknown;
  /** Plain-language summary of what the action would do, or why a branch was taken. */
  note?: string;
  output?: unknown;
  next?: string | null;
  mocked?: 'empty' | 'given' | 'recorded';
  warning?: string;
}

export interface SimResult {
  outcome: 'success' | 'failure' | 'stopped' | 'not simulated';
  endStep?: string;
  failure?: string;
  steps: SimStep[];
  /** Step names in the order they ran (top level), for comparing with a real run. */
  path: string[];
  warnings: string[];
}

export interface SimOptions {
  /** Step name → output to use instead of running the action. */
  mocks?: Record<string, unknown>;
  /** Outputs recorded from a real execution, used when no mock is given. */
  recorded?: Record<string, unknown>;
  now?: Date;
  /** Iterations simulated per loop (the rest are counted, not run). */
  maxLoopItems?: number;
  maxSteps?: number;
}

type StepDef = Record<string, unknown> & { type?: string; actionId?: string; nextStep?: string; attributes?: Record<string, unknown> };
type Definition = { start?: string; steps?: Record<string, StepDef> };

/** How a step's output is named in JSONPath: "HTTP Request" → hTTPRequest, "Get List of Identities" → getListOfIdentities. */
export function stepKey(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const joined = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  return joined ? joined[0]!.toLowerCase() + joined.slice(1) : '';
}

const DAY = 86_400_000;

class Sim {
  steps: SimStep[] = [];
  warnings: string[] = [];
  count = 0;
  constructor(private o: SimOptions) {}
  private now() {
    return this.o.now ?? new Date();
  }

  run(def: Definition, data: Record<string, unknown>, depth: number, path: string[]): { outcome: SimResult['outcome']; endStep?: string; failure?: string } {
    let name = def.start;
    const steps = def.steps ?? {};
    if (!name) return { outcome: 'not simulated', failure: 'the workflow has no start step' };
    const seen = new Map<string, number>();
    while (name) {
      if (++this.count > (this.o.maxSteps ?? 2000)) {
        this.warnings.push('Stopped after too many steps (a loop between steps?).');
        return { outcome: 'stopped' };
      }
      seen.set(name, (seen.get(name) ?? 0) + 1);
      const s: StepDef | undefined = steps[name];
      if (!s) {
        this.steps.push({ depth, step: name, kind: 'unknown', warning: 'This step does not exist in the definition.' });
        return { outcome: 'not simulated', failure: `step "${name}" does not exist` };
      }
      path.push(name);
      const type = String(s.type ?? '').toLowerCase();
      const actionId = String(s.actionId ?? (s.attributes as Record<string, unknown> | undefined)?.['id'] ?? '');
      if (type === 'success' || actionId === 'sp:operator-success') {
        this.steps.push({ depth, step: name, kind: 'end', note: 'Ends here: success' });
        return { outcome: 'success', endStep: name };
      }
      if (type === 'failure' || actionId === 'sp:operator-failure') {
        const a = this.resolve(s.attributes ?? {}, data) as Record<string, unknown>;
        const why = String(a['failureName'] ?? a['name'] ?? 'failure');
        this.steps.push({ depth, step: name, kind: 'end', note: `Ends here: failure (${why})`, resolved: a });
        return { outcome: 'failure', endStep: name, failure: why };
      }
      if (type === 'choice' || Array.isArray(s['choiceList'])) {
        name = this.choice(name, s, data, depth) ?? undefined;
        continue;
      }
      if (/define-variable|update-variable/.test(actionId)) {
        data[stepKey(name)] = this.variables(name, s, data, depth);
        name = s.nextStep;
        continue;
      }
      if (/loop/.test(actionId)) {
        data[stepKey(name)] = this.loop(name, s, data, depth);
        name = s.nextStep;
        continue;
      }
      data[stepKey(name)] = this.action(name, s, data, depth);
      name = s.nextStep;
    }
    this.warnings.push('A branch ended without an end step.');
    return { outcome: 'stopped' };
  }

  // ------------------------------------------------------------ resolving values

  path(p: string, data: Record<string, unknown>): unknown {
    try {
      return evaluate(p, data);
    } catch (e) {
      throw new JsonPathError(`${(e as Error).message}`);
    }
  }
  /** Resolves "key.$" JSONPath attributes and {{ $.x }} inline templates, recursively. */
  resolve(v: unknown, data: Record<string, unknown>): unknown {
    if (typeof v === 'string') return this.inline(v, data);
    if (Array.isArray(v)) return v.map((x) => this.resolve(x, data));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k.endsWith('.$') && typeof x === 'string') {
          out[k.slice(0, -2)] = x.trim() === '' ? null : x.trim().startsWith('$') ? this.path(x.trim(), data) : x;
        } else if (/secret|password/i.test(k)) out[k] = x ? '(hidden)' : x;
        else out[k] = this.resolve(x, data);
      }
      return out;
    }
    return v;
  }
  inline(s: string, data: Record<string, unknown>): unknown {
    if (!s.includes('{{')) return s;
    const whole = /^\s*\{\{\s*(\$[^}]*?)\s*\}\}\s*$/.exec(s);
    const render = (expr: string): unknown => {
      let e = expr.trim();
      let json = false;
      if (e.endsWith('.JSON()')) {
        json = true;
        e = e.slice(0, -'.JSON()'.length);
      }
      const v = this.path(e, data);
      if (json) return JSON.stringify(v ?? null);
      return v;
    };
    if (whole && !whole[1]!.endsWith('.JSON()')) return render(whole[1]!);
    return s.replace(/\{\{\s*(\$[^}]*?)\s*\}\}/g, (_m, e: string) => {
      const v = render(e);
      if (v === undefined || v === null) return '';
      if (typeof v === 'object') {
        if (!e.trim().endsWith('.JSON()')) this.warnings.push(`{{ ${e.trim()} }} is a list or object; ISC writes it in Go format unless you add .JSON()`);
        return Array.isArray(v) ? `[${v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ')}]` : JSON.stringify(v);
      }
      return String(v);
    });
  }

  // ------------------------------------------------------------ actions

  private action(name: string, s: StepDef, data: Record<string, unknown>, depth: number): unknown {
    const actionId = String(s.actionId ?? '');
    let resolved: unknown;
    let warning: string | undefined;
    try {
      resolved = this.resolve(s.attributes ?? {}, data);
    } catch (e) {
      warning = `Could not resolve the inputs: ${(e as Error).message}`;
    }
    let output: unknown;
    let mocked: SimStep['mocked'];
    if (this.o.mocks && name in this.o.mocks) {
      output = this.o.mocks[name];
      mocked = 'given';
    } else if (this.o.recorded && name in this.o.recorded) {
      output = this.o.recorded[name];
      mocked = 'recorded';
    } else {
      output = {};
      mocked = 'empty';
    }
    this.steps.push({ depth, step: name, kind: 'action', actionId, resolved, note: describe(actionId, resolved as Record<string, unknown>), output, next: s.nextStep ?? null, mocked, warning });
    return output;
  }

  // ------------------------------------------------------------ choices

  private choice(name: string, s: StepDef, data: Record<string, unknown>, depth: number): string | null {
    const list = (s['choiceList'] as Record<string, unknown>[]) ?? [];
    for (const [i, c] of list.entries()) {
      const r = this.compare(c, data);
      if (r.unsupported) {
        this.steps.push({ depth, step: name, kind: 'choice', warning: r.unsupported, note: 'Cannot simulate this comparison; the run stops here.' });
        this.warnings.push(`${name}: ${r.unsupported}`);
        return null;
      }
      if (r.result) {
        this.steps.push({ depth, step: name, kind: 'choice', note: `Condition ${i + 1} is true: ${r.text}`, next: String(c['nextStep'] ?? '') });
        return String(c['nextStep'] ?? '') || null;
      }
    }
    const fallback = String(s['defaultStep'] ?? '');
    this.steps.push({ depth, step: name, kind: 'choice', note: list.length ? `No condition is true (${list.map((c) => this.compare(c, data).text).join('; ')}): default` : 'No conditions: default', next: fallback || null });
    return fallback || null;
  }

  private operand(c: Record<string, unknown>, key: 'variableA' | 'variableB', data: Record<string, unknown>): unknown {
    if (typeof c[`${key}.$`] === 'string' && String(c[`${key}.$`]).trim()) return this.path(String(c[`${key}.$`]).trim(), data);
    if (key === 'variableB' && c['valueB'] !== undefined) return c['valueB'];
    const v = c[key];
    return typeof v === 'string' ? this.inline(v, data) : v;
  }

  compare(c: Record<string, unknown>, data: Record<string, unknown>): { result: boolean; text: string; unsupported?: string } {
    const comp = String(c['comparator'] ?? '');
    let a: unknown;
    let b: unknown;
    try {
      a = this.operand(c, 'variableA', data);
      b = this.operand(c, 'variableB', data);
    } catch (e) {
      return { result: false, text: '', unsupported: (e as Error).message };
    }
    let note = '';
    // A JSONPath filter returns a one-item list; ISC workflows compare it as that item.
    if (!/Contains/.test(comp)) {
      if (Array.isArray(a) && a.length === 1) {
        a = a[0];
        note = ' (one-item list used as its value)';
      }
      if (Array.isArray(b) && b.length === 1) {
        b = b[0];
        note = ' (one-item list used as its value)';
      }
    }
    const show = (x: unknown) => (x === undefined ? 'nothing' : JSON.stringify(x));
    const text = `${show(a)} ${comp} ${show(b)}${note}`;
    const r = comparator(comp, a, b, this.now());
    if (r === 'unsupported') return { result: false, text, unsupported: `comparator "${comp}" is not available offline` };
    return { result: r, text };
  }

  // ------------------------------------------------------------ Define Variable

  private variables(name: string, s: StepDef, data: Record<string, unknown>, depth: number): Record<string, unknown> {
    const a = (s.attributes ?? {}) as Record<string, unknown>;
    const vars = (a['variables'] as Record<string, unknown>[]) ?? [];
    const out: Record<string, unknown> = {};
    const notes: string[] = [];
    let warning: string | undefined;
    for (const v of vars) {
      const vname = stepKey(String(v['name'] ?? ''));
      let val: unknown;
      try {
        val = typeof v['variableA.$'] === 'string' && String(v['variableA.$']).trim() ? this.path(String(v['variableA.$']).trim(), data) : typeof v['variableA'] === 'string' ? this.inline(String(v['variableA']), data) : v['variableA'];
        for (const t of (v['transforms'] as Record<string, unknown>[]) ?? []) val = variableOp(t, val, data, this);
      } catch (e) {
        warning = `${vname}: ${(e as Error).message}`;
        this.warnings.push(`${name}: ${warning}`);
        val = undefined;
      }
      out[vname] = val;
      notes.push(`${vname} = ${JSON.stringify(val ?? null)}`);
    }
    this.steps.push({ depth, step: name, kind: 'variable', note: notes.join('; '), output: out, next: s.nextStep ?? null, warning });
    return out;
  }

  // ------------------------------------------------------------ loops

  private loop(name: string, s: StepDef, data: Record<string, unknown>, depth: number): unknown {
    const a = (s.attributes ?? {}) as Record<string, unknown>;
    const items = typeof a['input.$'] === 'string' ? this.path(String(a['input.$']), data) : a['input'];
    const context = typeof a['context.$'] === 'string' && String(a['context.$']).trim() ? this.path(String(a['context.$']), data) : a['context'] ?? null;
    const list = items === undefined || items === null ? [] : Array.isArray(items) ? items : [items];
    const serial = /serial|for|while/.test(String(s.actionId));
    const limit = serial ? 1000 : 250;
    const runN = Math.min(list.length, this.o.maxLoopItems ?? 5);
    const header: SimStep = { depth, step: name, kind: 'loop', actionId: String(s.actionId), note: `Loops over ${list.length} item${list.length === 1 ? '' : 's'}${list.length > runN ? `; simulating the first ${runN}` : ''}`, next: s.nextStep ?? null };
    if (list.length > limit) header.warning = `ISC stops a ${serial ? 'serial' : 'parallel'} loop over more than ${limit} items; this run would fail.`;
    this.steps.push(header);
    const ok: unknown[] = [];
    const failed: unknown[] = [];
    for (let i = 0; i < runN; i++) {
      const sub = { loop: { loopInput: list[i], context } } as Record<string, unknown>;
      const r = this.run({ start: String(a['start'] ?? ''), steps: (a['steps'] as Record<string, StepDef>) ?? {} }, sub, depth + 1, []);
      (r.outcome === 'failure' ? failed : ok).push(list[i]);
    }
    return { loopOutput: { successfulItems: ok, failureItems: failed } };
  }
}

/** One comparison. 'unsupported' when it cannot be evaluated offline. */
export function comparator(comp: string, a: unknown, b: unknown, now: Date): boolean | 'unsupported' {
  const s = (x: unknown) => (x === undefined || x === null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));
  const n = (x: unknown) => (typeof x === 'number' ? x : Number(x));
  const t = (x: unknown) => Date.parse(String(x));
  if (comp.startsWith('String')) {
    const op = comp.slice(6);
    if (Array.isArray(a) && (op === 'Contains' || op === 'NotContains')) {
      const has = a.some((x) => s(x) === s(b) || s(x).includes(s(b)));
      return op === 'Contains' ? has : !has;
    }
    const x = s(a);
    const y = s(b);
    switch (op) {
      case 'Equals':
        return x === y;
      case 'NotEquals':
        return x !== y;
      case 'Contains':
        return x.includes(y);
      case 'NotContains':
        return !x.includes(y);
      case 'StartsWith':
        return x.startsWith(y);
      case 'EndsWith':
        return x.endsWith(y);
      case 'LessThan':
        return x < y;
      case 'GreaterThan':
        return x > y;
      case 'LessThanEquals':
        return x <= y;
      case 'GreaterThanEquals':
        return x >= y;
      case 'Matches':
        try {
          return new RegExp(y).test(x); // RE2 search: matches anywhere; an invalid pattern does not match
        } catch {
          return false;
        }
    }
    return 'unsupported';
  }
  if (comp.startsWith('Numeric')) {
    const x = n(a);
    const y = n(b);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    switch (comp.slice(7)) {
      case 'Equals':
        return x === y;
      case 'LessThan':
        return x < y;
      case 'GreaterThan':
        return x > y;
      case 'LessThanEquals':
        return x <= y;
      case 'GreaterThanEquals':
        return x >= y;
    }
    return 'unsupported';
  }
  if (comp.startsWith('Timestamp')) {
    const x = t(a);
    if (!Number.isFinite(x)) return false;
    const m = /^Timestamp(Equals|LessThan|GreaterThan|LessThanEquals|GreaterThanEquals)(?:XDay(Ago|Future))?$/.exec(comp);
    if (!m) return 'unsupported';
    let y: number;
    if (m[2]) {
      const days = n(b);
      if (!Number.isFinite(days)) return false;
      y = now.getTime() + (m[2] === 'Ago' ? -1 : 1) * days * DAY;
    } else {
      y = t(b);
      if (!Number.isFinite(y)) return false;
    }
    switch (m[1]) {
      case 'Equals':
        return new Date(x).toISOString().slice(0, 10) === new Date(y).toISOString().slice(0, 10);
      case 'LessThan':
        return x < y;
      case 'GreaterThan':
        return x > y;
      case 'LessThanEquals':
        return x <= y;
      default:
        return x >= y;
    }
  }
  if (comp.startsWith('Boolean')) {
    const bool = (x: unknown) => (typeof x === 'boolean' ? x : String(x).toLowerCase() === 'true');
    return comp === 'BooleanEquals' ? bool(a) === bool(b) : 'unsupported';
  }
  // Verify Data Type
  if (/present|exist/i.test(comp)) return /not/i.test(comp) ? a === undefined : a !== undefined;
  if (/null/i.test(comp)) return /not/i.test(comp) ? a !== null && a !== undefined : a === null || a === undefined;
  if (/boolean/i.test(comp)) return typeof a === 'boolean' || a === 'true' || a === 'false';
  if (/numer|number/i.test(comp)) return typeof a === 'number' || (typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a)));
  if (/string/i.test(comp)) return typeof a === 'string';
  if (/timestamp/i.test(comp)) return typeof a === 'string' && Number.isFinite(Date.parse(a));
  return 'unsupported';
}

/** One Define Variable operation, recognised by its id (sp:transform:trim:string, ...). */
function variableOp(t: Record<string, unknown>, val: unknown, data: Record<string, unknown>, sim: Sim): unknown {
  const id = String(t['id'] ?? '').toLowerCase();
  const inp = (t['input'] ?? {}) as Record<string, unknown>;
  const arg = (k: string): unknown => {
    if (typeof inp[`${k}.$`] === 'string' && String(inp[`${k}.$`]).trim()) return sim.path(String(inp[`${k}.$`]).trim(), data);
    const v = inp[k];
    return typeof v === 'string' ? sim.inline(v, data) : v;
  };
  const str = val === undefined || val === null ? '' : String(val);
  if (id.includes('concat')) return str + String(arg('variableB') ?? arg('value') ?? '');
  if (id.includes('substring')) {
    const start = Number(arg('start') ?? arg('startsFrom') ?? 0);
    const end = arg('end');
    const len = arg('length');
    if (end !== undefined && end !== null && end !== '') return str.substring(start, Number(end));
    if (len !== undefined && len !== null && len !== '') return str.substr(start, Number(len));
    return str.substring(start);
  }
  if (id.includes('trim')) {
    const pre = arg('prefix');
    const post = arg('postfix') ?? arg('suffix');
    const both = (pre === undefined && post === undefined) || (pre !== false && post !== false && pre !== 'false' && post !== 'false');
    if (both) return str.trim();
    return pre === true || pre === 'true' ? str.replace(/^\s+/, '') : str.replace(/\s+$/, '');
  }
  if (id.includes('replace')) {
    const pattern = String(arg('pattern') ?? '');
    const repl = String(arg('replacement') ?? '');
    try {
      return str.replace(new RegExp(pattern, 'g'), repl);
    } catch {
      return str.split(pattern).join(repl);
    }
  }
  if (id.includes('index')) return str.indexOf(String(arg('pattern') ?? ''));
  if (/lower/.test(id)) return str.toLowerCase();
  if (/upper/.test(id)) return str.toUpperCase();
  if (id.includes('time') || id.includes('date')) {
    const d = Date.parse(str);
    if (!Number.isFinite(d)) throw new Error(`"${str}" is not a date`);
    if (/format/.test(id)) throw new Error('the Date Formatter operation is not available offline');
    const len = Number(arg('length') ?? 0);
    const unit = String(arg('unit') ?? 'days').toLowerCase();
    const sign = /subtract|minus/.test(id) ? -1 : 1;
    const dt = new Date(d);
    if (/month/.test(unit)) dt.setUTCMonth(dt.getUTCMonth() + sign * len);
    else if (/year/.test(unit)) dt.setUTCFullYear(dt.getUTCFullYear() + sign * len);
    else dt.setTime(dt.getTime() + sign * len * ({ second: 1000, seconds: 1000, minute: 60_000, minutes: 60_000, hour: 3_600_000, hours: 3_600_000, day: DAY, days: DAY }[unit] ?? DAY));
    return dt.toISOString();
  }
  if (/add|subtract|multiply|divide|modulo/.test(id)) {
    const a = Number(val);
    const b = Number(arg('variableB') ?? arg('value'));
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('number operation on something that is not a number');
    const r = /add/.test(id) ? a + b : /subtract/.test(id) ? a - b : /multiply/.test(id) ? a * b : /divide/.test(id) ? a / b : a % b;
    return String(r);
  }
  throw new Error(`operation "${t['id']}" is not available offline`);
}

/** What an action would do, in plain words. */
export function describe(actionId: string, a: Record<string, unknown> | undefined): string {
  const x = a ?? {};
  const s = (k: string) => (x[k] === undefined || x[k] === null || x[k] === '' ? undefined : typeof x[k] === 'object' ? JSON.stringify(x[k]) : String(x[k]));
  if (/sp:http/.test(actionId)) return `Would send HTTP ${s('method') ?? 'GET'} ${s('url') ?? '(no URL)'}${s('jsonRequestBody') || s('jsonPatchRequestBody') || s('formRequestBody') ? ` with body ${s('jsonRequestBody') ?? s('jsonPatchRequestBody') ?? s('formRequestBody')}` : ''}`;
  if (/send-email/.test(actionId)) return `Would email ${s('recipientEmailList') ?? s('recipientId') ?? s('to') ?? '(recipients)'}: "${s('subject') ?? ''}"`;
  if (/servicenow/i.test(actionId)) return `Would ${s('operation') ?? 'create or update'} a ServiceNow ticket`;
  if (/access/.test(actionId) && /manage|request/.test(actionId)) return `Would ${s('requestType') ?? 'request'} access for ${s('requestedFor') ?? s('identityId') ?? '(identity)'}`;
  if (/disable|enable|unlock/.test(actionId)) return `Would change an account (${actionId.replace(/^sp:/, '')})`;
  if (/get-|search/.test(actionId)) return `Would read data (${actionId.replace(/^sp:/, '')})`;
  if (/form/.test(actionId)) return 'Would send a form and wait for an answer';
  if (/wait/.test(actionId)) return 'Would wait';
  return `Would run ${actionId || 'an action'}`;
}

export function simulate(def: Definition, trigger: unknown, o: SimOptions = {}): SimResult {
  const sim = new Sim(o);
  const path: string[] = [];
  const data: Record<string, unknown> = { trigger };
  let r: ReturnType<Sim['run']>;
  try {
    r = sim.run(def, data, 0, path);
  } catch (e) {
    sim.warnings.push((e as Error).message);
    r = { outcome: 'not simulated', failure: (e as Error).message };
  }
  return { outcome: r.outcome, endStep: r.endStep, failure: r.failure, steps: sim.steps, path, warnings: [...new Set(sim.warnings)] };
}

// ------------------------------------------------------------ replay of real executions

export interface RecordedRun {
  trigger: unknown;
  /** Step name → recorded output. */
  outputs: Record<string, unknown>;
  /** Step names in the order the real run executed them (top level and inside loops). */
  executed: string[];
  status?: string;
  definition?: Definition;
}

/**
 * Reads a workflow execution history (history-v2 or the older list of events).
 * Lenient on purpose: it looks for the trigger input and for step names and
 * results wherever the events carry them.
 */
export function readHistory(h: unknown, stepNames: string[]): RecordedRun {
  const doc = (h && typeof h === 'object' && !Array.isArray(h) ? h : {}) as Record<string, unknown>;
  const events = (Array.isArray(h) ? h : Array.isArray(doc['history']) ? doc['history'] : []) as Record<string, unknown>[];
  const names = new Set(stepNames);
  const byKey = new Map(stepNames.map((n) => [stepKey(n), n]));
  let trigger: unknown = (doc['trigger'] as Record<string, unknown> | undefined)?.['input'] ?? doc['input'];
  const outputs: Record<string, unknown> = {};
  const executed: string[] = [];
  for (const e of events) {
    const at = (e['attributes'] ?? {}) as Record<string, unknown>;
    const type = String(e['type'] ?? '');
    if (trigger === undefined && /ExecutionStarted/.test(type)) trigger = at['input'] ?? at['trigger'];
    const raw = [at['technicalName'], at['displayName'], at['stepName'], at['name']].map((x) => (typeof x === 'string' ? x : undefined));
    const name = raw.map((x) => (x && names.has(x) ? x : x && byKey.get(x))).find(Boolean);
    if (!name) continue;
    if (/Scheduled|Started/.test(type) && executed[executed.length - 1] !== name) executed.push(name);
    if (/Completed/.test(type) && (at['result'] !== undefined || at['output'] !== undefined)) outputs[name] = at['result'] ?? at['output'];
  }
  return { trigger, outputs, executed, status: typeof doc['status'] === 'string' ? (doc['status'] as string) : undefined, definition: doc['definition'] as Definition | undefined };
}

/** One step of a real run, as ISC recorded it. Fields ISC did not record stay undefined. */
export interface RecordedStep {
  step: string;
  kind?: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  at?: string;
  seconds?: number;
  attempts?: number;
}

function errorText(o: unknown, depth = 0): string | undefined {
  if (typeof o === 'string') return o || undefined;
  if (depth > 3 || !o || typeof o !== 'object') return undefined;
  const entries = Object.entries(o as Record<string, unknown>);
  for (const [k, v] of entries) if (typeof v === 'string' && v.trim() && /error|failure|reason|message|cause|detail/i.test(k)) return v;
  for (const [, v] of entries) {
    const r = errorText(v, depth + 1);
    if (r && typeof v === 'object') return r;
  }
  return undefined;
}

/**
 * The steps of a real run in the order they ran, each with what it received and wrote.
 * Reads the events leniently, like readHistory: a step is any event that names one.
 */
export function recordedSteps(h: unknown): { trigger: unknown; status?: string; steps: RecordedStep[] } {
  const doc = (h && typeof h === 'object' && !Array.isArray(h) ? h : {}) as Record<string, unknown>;
  const events = (Array.isArray(h) ? h : Array.isArray(doc['history']) ? doc['history'] : []) as Record<string, unknown>[];
  let trigger: unknown = (doc['trigger'] as Record<string, unknown> | undefined)?.['input'] ?? doc['input'];
  const steps: RecordedStep[] = [];
  let open: RecordedStep | undefined;
  const stamp = (e: Record<string, unknown>) => (typeof e['timestamp'] === 'string' ? e['timestamp'] : typeof e['eventTime'] === 'string' ? e['eventTime'] : undefined);
  for (const e of events) {
    const at = (e['attributes'] ?? {}) as Record<string, unknown>;
    const type = String(e['type'] ?? '');
    if (trigger === undefined && /ExecutionStarted/.test(type)) trigger = at['input'] ?? at['trigger'];
    const name = [at['displayName'], at['stepName'], at['technicalName'], at['name']].find((x) => typeof x === 'string' && x) as string | undefined;
    if (!name) continue;
    if (!open || open.step !== name || open.output !== undefined || open.error !== undefined) {
      open = { step: name, at: stamp(e) };
      steps.push(open);
    }
    const kind = [at['actionId'], at['activityType'], at['type']].find((x) => typeof x === 'string' && x) as string | undefined;
    if (kind && !open.kind) open.kind = kind;
    if (/Scheduled|Started/.test(type) && open.input === undefined) open.input = at['input'] ?? at['attributes'] ?? at['arguments'];
    if (typeof at['attempt'] === 'number') open.attempts = Math.max(open.attempts ?? 0, at['attempt'] as number);
    const done = /Completed|Failed|TimedOut|Canceled/.test(type);
    if (/Completed/.test(type)) open.output = at['result'] ?? at['output'] ?? null;
    if (/Failed|TimedOut/.test(type)) open.error = errorText(at) ?? type;
    if (done) {
      const from = Date.parse(open.at ?? '');
      const to = Date.parse(stamp(e) ?? '');
      if (Number.isFinite(from) && Number.isFinite(to) && to >= from) open.seconds = Math.round((to - from) / 100) / 10;
    }
  }
  return { trigger, status: typeof doc['status'] === 'string' ? (doc['status'] as string) : undefined, steps };
}

/** Steps of a definition, including those inside loops. */
export function allStepNames(def: Definition | undefined): string[] {
  const out: string[] = [];
  const walk = (steps: Record<string, StepDef> | undefined) => {
    for (const [n, s] of Object.entries(steps ?? {})) {
      out.push(n);
      const inner = (s.attributes as Record<string, unknown> | undefined)?.['steps'];
      if (inner && typeof inner === 'object') walk(inner as Record<string, StepDef>);
    }
  };
  walk(def?.steps);
  return out;
}

export interface ReplayResult {
  executionId: string;
  started?: string;
  realStatus?: string;
  realPath: string[];
  simPath: string[];
  same: boolean;
  /** First step where the paths differ. */
  divergence?: { index: number; real?: string; simulated?: string };
  outcome: SimResult['outcome'];
  warnings: string[];
  noTrigger?: boolean;
}

/** Replays a recorded run through a definition (the same one to check the simulator, or a draft to see what would change). */
export function replay(def: Definition, run: RecordedRun, executionId: string, o: SimOptions = {}): ReplayResult {
  if (run.trigger === undefined) return { executionId, realPath: run.executed, simPath: [], same: false, outcome: 'not simulated', warnings: ['The history does not include the trigger input.'], noTrigger: true };
  const sim = simulate(def, run.trigger, { ...o, recorded: run.outputs, maxLoopItems: o.maxLoopItems ?? 0 });
  const isEnd = (n: string) => {
    const s = def.steps?.[n];
    return !!s && (String(s.type).toLowerCase() === 'success' || String(s.type).toLowerCase() === 'failure');
  };
  const top = new Set(Object.keys(def.steps ?? {}));
  const realTop = run.executed.filter((n) => top.has(n) && !isEnd(n));
  const simTop = sim.path.filter((n) => !isEnd(n));
  let idx = -1;
  for (let i = 0; i < Math.max(realTop.length, simTop.length); i++)
    if (realTop[i] !== simTop[i]) {
      idx = i;
      break;
    }
  return {
    executionId,
    realStatus: run.status,
    realPath: realTop,
    simPath: simTop,
    same: idx < 0,
    divergence: idx < 0 ? undefined : { index: idx, real: realTop[idx], simulated: simTop[idx] },
    outcome: sim.outcome,
    warnings: sim.warnings,
  };
}
