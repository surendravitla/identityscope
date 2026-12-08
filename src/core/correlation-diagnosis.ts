/**
 * Uncorrelated account diagnosis: for each account of a source that ISC could not link to an
 * identity, the value it tried to match on and the reason it found nobody. The source's
 * correlation settings are read from ISC and each account's value is looked up among the
 * identities as they are now. Read-only (GET and the search).
 */
import { DEFAULT_MACHINE_WORDS, nameMatcher } from './non-human.js';
import { plainReason } from './plain.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);

export type Reason = 'empty' | 'none' | 'close' | 'several' | 'now' | 'not-evaluated' | 'no-settings';
export const REASON_TEXT: Record<Reason, string> = {
  empty: 'Nothing to match on',
  none: 'No identity has this value',
  close: 'Close, but not equal',
  several: 'More than one identity',
  now: 'Matches now',
  'not-evaluated': 'Not evaluated',
  'no-settings': 'No correlation settings',
};

export interface MatchRule {
  identityAttribute: string;
  accountAttribute: string;
  operation: string;
  ignoreCase: boolean;
  /** False for a comparison this page cannot work out (not "equals", or with a filter of its own). */
  evaluated: boolean;
}
export interface DiagnosisRow {
  account: string;
  nativeIdentity: string;
  disabled: boolean;
  created: string | null;
  tried: string;
  reason: Reason;
  identity: string;
  meaning: string;
}
export interface Diagnosis {
  source: string;
  rules: MatchRule[];
  /** The source also has a correlation rule written in code, which this page cannot run. */
  codeRule: string | null;
  rows: DiagnosisRow[];
  totals: Record<Reason, number> & { accounts: number; identities: number };
  notes: string[];
}

/** Identities by the value of one attribute, exact and in the loosened forms used for "close". */
export interface ValueIndex {
  exact: Map<string, string[]>;
  lower: Map<string, string[]>;
  loose: Map<string, string[]>;
}
const loosen = (v: string) => v.trim().toLowerCase().replace(/^0+(?=.)/, '');
export function emptyIndex(): ValueIndex {
  return { exact: new Map(), lower: new Map(), loose: new Map() };
}
export function addToIndex(ix: ValueIndex, value: string, identity: string): void {
  const put = (m: Map<string, string[]>, k: string) => {
    const l = m.get(k);
    if (!l) m.set(k, [identity]);
    else if (l.length < 5) l.push(identity);
  };
  put(ix.exact, value);
  put(ix.lower, value.toLowerCase());
  put(ix.loose, loosen(value));
}

/** What looking one value up gives: the identities that match, or the ones that nearly do and why. */
export function lookUp(ix: ValueIndex, value: string, ignoreCase: boolean): { reason: 'none' | 'close' | 'several' | 'now'; identities: string[]; why?: string } {
  const hit = ignoreCase ? ix.lower.get(value.toLowerCase()) : ix.exact.get(value);
  if (hit?.length) return { reason: hit.length > 1 ? 'several' : 'now', identities: hit };
  const near = ix.loose.get(loosen(value));
  if (!near?.length) return { reason: 'none', identities: [] };
  const other = [...ix.exact.keys()].find((k) => loosen(k) === loosen(value)) ?? '';
  const why = value !== value.trim() || other !== other.trim() ? 'spaces at the start or end' : value.toLowerCase() === other.toLowerCase() ? 'upper and lower case' : 'leading zeros';
  return { reason: 'close', identities: near, why };
}

const SPECIAL: Record<string, string> = { uid: 'name', name: 'name', email: 'email', displayName: 'displayName' };
function identityValue(p: Record<string, unknown>, attribute: string): string | undefined {
  const a = obj(p['attributes']);
  const v = a[attribute] ?? (SPECIAL[attribute] ? p[SPECIAL[attribute]!] : undefined);
  return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
}
function accountValue(a: Record<string, unknown>, attribute: string): string | undefined {
  const at = obj(a['attributes']);
  const v = attribute in at ? at[attribute] : attribute === 'name' || attribute === 'nativeIdentity' ? a[attribute] : undefined;
  if (Array.isArray(v)) return v.length ? String(v[0]) : undefined;
  return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
}

export async function correlationDiagnosis(t: Transport, o: { sourceId: string; max?: number; onProgress?: (m: string) => void }): Promise<Diagnosis> {
  if (!/^[A-Za-z0-9-]+$/.test(o.sourceId)) throw new Error('Pick a source.');
  const notes: string[] = [];
  const max = o.max ?? 20_000;
  o.onProgress?.('Reading the source and its correlation settings...');
  const src = obj((await t.request({ method: 'GET', path: `/sources/v1/${o.sourceId}` })).data);
  let source = str(src['name']) ?? o.sourceId;
  const codeRule = str(obj(src['accountCorrelationRule'])['name']) ?? null;
  let assignments: Record<string, unknown>[] = [];
  try {
    assignments = arr(obj((await t.request({ method: 'GET', path: `/sources/v1/${o.sourceId}/correlation-config` })).data)['attributeAssignments']).map(obj);
  } catch (e) {
    notes.push(`The correlation settings of ${source} could not be read (${plainReason(e)}).`);
  }

  o.onProgress?.('Reading uncorrelated accounts...');
  const accounts: Record<string, unknown>[] = [];
  let more = 0;
  for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(o.sourceId)} and uncorrelated eq true` }, { max: 1_000_000 })) {
    if (a['uncorrelated'] === false) continue;
    if (source === o.sourceId) source = str(a['sourceName']) ?? source;
    if (accounts.length < max) accounts.push(a);
    else more++;
    if ((accounts.length + more) % 5000 === 0) o.onProgress?.(`Reading uncorrelated accounts... ${(accounts.length + more).toLocaleString('en-US')}`);
  }
  if (more) notes.push(`${(accounts.length + more).toLocaleString('en-US')} uncorrelated accounts; the first ${max.toLocaleString('en-US')} were diagnosed.`);

  // ISC's settings name an identity attribute and an account attribute. Which of the two fields
  // holds which is taken from the accounts themselves: the one that is an attribute of the accounts.
  const known = new Set<string>(['name', 'nativeIdentity']);
  for (const a of accounts.slice(0, 500)) for (const k of Object.keys(obj(a['attributes']))) known.add(k);
  const rules = assignments.map((x): MatchRule => {
    const p = String(x['property'] ?? '');
    const v = String(x['value'] ?? '');
    const swapped = !known.has(v) && known.has(p);
    const op = String(x['operation'] ?? 'EQ');
    const plain = (x: string) => x.replace(/^attribute\./, '');
    return { identityAttribute: plain(swapped ? v : p), accountAttribute: plain(swapped ? p : v), operation: op, ignoreCase: x['ignoreCase'] === true, evaluated: op === 'EQ' && x['complex'] !== true && !str(x['filterString']) };
  });
  if (codeRule) notes.push(`${source} also has a correlation rule written in code ("${codeRule}"). This page cannot run it, so an account the rule would link can still show a reason here.`);
  if (rules.some((r) => !r.evaluated)) notes.push('A setting that does not compare with "equals", or that has a filter of its own, is not worked out here.');

  const usable = rules.filter((r) => r.evaluated);
  const index = new Map<string, ValueIndex>(usable.map((r) => [r.identityAttribute, emptyIndex()]));
  let identities = 0;
  if (usable.length && accounts.length) {
    o.onProgress?.('Reading identities...');
    for await (const p of pageSearch(t, ['identities'], '*', { includeNested: false, max: 2_000_000 })) {
      identities++;
      if (identities % 10_000 === 0) o.onProgress?.(`Reading identities... ${identities.toLocaleString('en-US')}`);
      const label = str(p['displayName']) ?? str(p['name']) ?? String(p['id']);
      for (const [attribute, ix] of index) {
        const v = identityValue(p, attribute);
        if (v !== undefined && v !== '') addToIndex(ix, v, label);
      }
    }
  }

  const machine = nameMatcher(DEFAULT_MACHINE_WORDS, 'edge');
  const rows = accounts.map((a): DiagnosisRow => {
    const name = String(a['name'] ?? a['nativeIdentity'] ?? a['id']);
    const base = { account: name, nativeIdentity: str(a['nativeIdentity']) ?? '', disabled: a['disabled'] === true, created: str(a['created']) ?? null };
    const service = machine(name) ? ' The name looks like a service account: it will not match a person, so give it an owner in ISC.' : '';
    if (!rules.length) return { ...base, tried: '', reason: 'no-settings', identity: '', meaning: codeRule ? 'This source links accounts with a rule written in code, which cannot be run here.' : 'The source has no correlation settings, so ISC has nothing to link its accounts with.' };
    if (!usable.length) return { ...base, tried: rules.map((r) => r.accountAttribute).join(', '), reason: 'not-evaluated', identity: '', meaning: 'The settings of this source use a comparison this page cannot work out.' };
    // ISC tries the settings in order and takes the first that finds an identity.
    let best: DiagnosisRow | undefined;
    const rank: Record<string, number> = { now: 4, several: 3, close: 2, none: 1 };
    for (const r of usable) {
      const value = accountValue(a, r.accountAttribute);
      if (value === undefined || value.trim() === '') continue;
      const found = lookUp(index.get(r.identityAttribute)!, value, r.ignoreCase);
      const tried = `${r.accountAttribute} = ${value}`;
      const who = found.identities.slice(0, 3).join('; ') + (found.identities.length > 3 ? '; ...' : '');
      const meaning =
        found.reason === 'now'
          ? `One identity has this ${r.identityAttribute} today. The account should link at the next account aggregation of the source.`
          : found.reason === 'several'
            ? `${found.identities.length >= 5 ? 'Five or more' : found.identities.length} identities have this ${r.identityAttribute}, so ISC cannot choose one. Usually a duplicate identity.`
            : found.reason === 'close'
              ? `An identity has nearly this ${r.identityAttribute}; the difference is ${found.why}. The values must be equal${r.ignoreCase ? ' apart from upper and lower case' : ''}.`
              : `No identity has ${r.identityAttribute} ${value}. Often a leaver who is no longer in the HR source, or a wrong value on the account.`;
      const row: DiagnosisRow = { ...base, tried, reason: found.reason, identity: who, meaning };
      if (!best || rank[row.reason]! > rank[best.reason]!) best = row;
      if (found.reason === 'now') break;
    }
    if (best) return best.reason === 'none' ? { ...best, meaning: best.meaning + service } : best;
    const attrs = usable.map((r) => r.accountAttribute).join(', ');
    return { ...base, tried: usable.map((r) => `${r.accountAttribute} = (empty)`).join('; '), reason: 'empty', identity: '', meaning: `The account has no ${attrs}. Fill it on the application, or match on another attribute.${service}` };
  });
  const order: Reason[] = ['empty', 'none', 'close', 'several', 'now', 'not-evaluated', 'no-settings'];
  rows.sort((x, y) => order.indexOf(x.reason) - order.indexOf(y.reason) || x.account.localeCompare(y.account));
  const totals = { accounts: rows.length, identities, empty: 0, none: 0, close: 0, several: 0, now: 0, 'not-evaluated': 0, 'no-settings': 0 } as Diagnosis['totals'];
  for (const r of rows) totals[r.reason]++;
  if (usable.length) notes.push('Each value is looked up among the identities as they are now, the way the settings describe. "Close" covers upper and lower case, spaces at the start or end, and leading zeros.');
  return { source, rules, codeRule, rows, totals, notes };
}

export const DIAGNOSIS_COLUMNS = ['Account', 'Native identity', 'State', 'What ISC tried to match', 'Reason', 'Identity', 'What it means', 'Created'];
export const diagnosisCells = (d: Diagnosis): (string | null)[][] => d.rows.map((r) => [r.account, r.nativeIdentity || null, r.disabled ? 'disabled' : 'active', r.tried || null, REASON_TEXT[r.reason], r.identity || null, r.meaning, r.created ? r.created.slice(0, 10) : null]);
