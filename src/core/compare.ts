/**
 * Compares the configuration of two tenants (for example sandbox and
 * production) by object name: what exists only in one, and what differs.
 * IDs, timestamps and secrets are ignored. Read-only on both tenants.
 */
import { exportCloudRules } from './cloud-rules.js';
import { redactSecrets } from './tenant.js';
import { pageList, pageSearch, type Transport } from './transport.js';

export type CompareKind =
  | 'sources'
  | 'provisioningPolicies'
  | 'transforms'
  | 'connectorRules'
  | 'cloudRules'
  | 'ruleUsage'
  | 'identityProfiles'
  | 'lifecycleStates'
  | 'identityAttributes'
  | 'roles'
  | 'accessProfiles'
  | 'governanceGroups'
  | 'segments'
  | 'sodPolicies'
  | 'passwordPolicies'
  | 'workflows'
  | 'triggerSubscriptions'
  | 'forms'
  | 'notificationTemplates';
/** optIn: not compared unless asked for (it starts a job in the tenant), and never in change history or the drift check. */
export const COMPARE_KINDS: { kind: CompareKind; label: string; optIn?: boolean }[] = [
  { kind: 'sources', label: 'Sources' },
  { kind: 'provisioningPolicies', label: 'Provisioning policies' },
  { kind: 'transforms', label: 'Transforms' },
  { kind: 'connectorRules', label: 'Connector rules' },
  { kind: 'cloudRules', label: 'Cloud rules (code)', optIn: true },
  { kind: 'ruleUsage', label: 'Where rules are used' },
  { kind: 'identityProfiles', label: 'Identity profiles' },
  { kind: 'lifecycleStates', label: 'Lifecycle states' },
  { kind: 'identityAttributes', label: 'Identity attributes' },
  { kind: 'roles', label: 'Roles' },
  { kind: 'accessProfiles', label: 'Access profiles' },
  { kind: 'governanceGroups', label: 'Governance groups' },
  { kind: 'segments', label: 'Access request segments' },
  { kind: 'sodPolicies', label: 'SOD policies' },
  { kind: 'passwordPolicies', label: 'Password policies' },
  { kind: 'workflows', label: 'Workflows' },
  { kind: 'triggerSubscriptions', label: 'Event trigger subscriptions' },
  { kind: 'forms', label: 'Forms' },
  { kind: 'notificationTemplates', label: 'Email templates' },
];

const VOLATILE = new Set([
  'id', 'created', 'modified', 'synced', '_type', '_version', 'pod', 'org', 'lastUpdated', 'lastAggregated', 'since', 'healthy', 'status', 'executionCount', 'failureCount', 'creator', 'modifiedBy',
  'cloudExternalId', 'cloudDisplayName', 'cloudCacheUpdate', 'hasFullAggregationCompleted', 'deltaAggregationEnabled', 'lastAggregatedRows', 'version', 'internal',
  // Bookkeeping that differs between tenants without being configuration.
  'identityCount', 'identityRefreshRequired', 'hasTimeBasedAttr', 'identityExceptionReportReference', 'sourceVersion', 'connectorFileUploadHistory', 'lastSyncDate', 'lastModified', 'lastRun', 'jwsHeader', 'jwsSignature',
]);
/** Dates kept as epoch numbers (1.6e12 ms) under date-like keys. */
const EPOCH_KEY = /(date|time|stamp|modified|updated?|synced?)$/i;
const ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Turns an object into a comparable form: names instead of references, no IDs, no timestamps, sorted lists. */
export function normalize(v: unknown): unknown {
  if (Array.isArray(v)) {
    const items = v.map(normalize).filter((x) => x !== undefined);
    const named = items.every((x) => x && typeof x === 'object' && !Array.isArray(x) && typeof (x as Record<string, unknown>)['name'] === 'string');
    if (named) return [...items].sort((a, b) => String((a as Record<string, unknown>)['name']).localeCompare(String((b as Record<string, unknown>)['name'])));
    if (items.every((x) => typeof x === 'string')) return [...items].sort();
    return items;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // A reference such as { type: 'IDENTITY', id: '...', name: 'Bob' } compares by its name.
    const keys = Object.keys(o);
    if (keys.length <= 3 && typeof o['name'] === 'string' && typeof o['id'] === 'string' && keys.every((k) => ['type', 'id', 'name'].includes(k))) return o['name'];
    const out: Record<string, unknown> = {};
    for (const k of keys.sort()) {
      if (VOLATILE.has(k)) continue;
      if (EPOCH_KEY.test(k) && /^\d{10,13}$/.test(String(o[k]))) continue;
      const x = normalize(o[k]);
      if (x === undefined || x === null || (Array.isArray(x) && x.length === 0) || (typeof x === 'object' && !Array.isArray(x) && Object.keys(x as object).length === 0)) continue;
      out[k] = x;
    }
    return out;
  }
  if (typeof v === 'string' && (ID.test(v) || TIME.test(v))) return undefined;
  return v;
}

/** A setting's key for the ignore list: list positions and line details taken out. */
export function settingKey(path: string): string {
  return path.replace(/ \(.*$/, '').replace(/\[\d+\]/g, '[]');
}

/** Takes ignored settings ("kind|setting") out; an object with no difference left counts as the same. */
export function applyIgnore(kinds: KindComparison[], ignore: Set<string>): KindComparison[] {
  if (!ignore.size) return kinds;
  return kinds.map((k) => {
    const different = [];
    let same = k.same;
    for (const d of k.different) {
      const left = d.differences.filter((x) => !ignore.has(`${k.kind}|${settingKey(x.path)}`));
      if (left.length) different.push({ ...d, differences: left });
      else same++;
    }
    return { ...k, different, same };
  });
}

export interface Difference {
  path: string;
  a: string;
  b: string;
}

const short = (v: unknown) => {
  if (v === undefined) return '(missing)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};

export function differences(a: unknown, b: unknown, path = '', out: Difference[] = [], max = 60): Difference[] {
  if (out.length >= max) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  const isObj = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x);
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a as object), ...Object.keys(b as object)])].sort();
    for (const k of keys) differences((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out, max);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.every((x) => typeof x === 'string') && b.every((x) => typeof x === 'string')) {
    const onlyA = (a as string[]).filter((x) => !(b as string[]).includes(x));
    const onlyB = (b as string[]).filter((x) => !(a as string[]).includes(x));
    out.push({ path: path || '(value)', a: onlyA.length ? `only here: ${onlyA.join(', ')}` : '(same items)', b: onlyB.length ? `only here: ${onlyB.join(', ')}` : '(same items)' });
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => differences(x, b[i], `${path}[${i}]`, out, max));
    return out;
  }
  if (typeof a === 'string' && typeof b === 'string' && (a.includes('\n') || b.includes('\n'))) {
    out.push(textDifference(path || '(value)', a, b));
    return out;
  }
  out.push({ path: path || '(value)', a: short(a), b: short(b) });
  return out;
}

/**
 * Rule code in one layout: spaces and line breaks collapsed, one statement per line (a new line after
 * each ; { and }). The same code saved with different line breaks then compares as the same, and a
 * difference is shown statement by statement.
 */
export function canonicalCode(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const lines = v
    .replace(/\r/g, '')
    .replace(/\s+/g, ' ')
    .replace(/([;{}])\s*/g, '$1\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.join('\n') + '\n';
}

/** Code or long text: where the first difference is and how many lines differ. Whitespace at line ends is ignored. */
export function textDifference(path: string, a: string, b: string): Difference {
  const lines = (x: string) => x.replace(/\r/g, '').replace(/\s+$/, '').split('\n').map((l) => l.trimEnd());
  const la = lines(a);
  const lb = lines(b);
  let first = -1;
  for (let i = 0; i < Math.max(la.length, lb.length); i++) {
    if (la[i] !== lb[i]) {
      first = i;
      break;
    }
  }
  if (first < 0) return { path, a: '(same apart from spacing)', b: '(same apart from spacing)' };
  // Lines only in one side, counted as multisets, so a line added near the top does not make every later line "differ".
  const left = new Map<string, number>();
  for (const l of la) left.set(l, (left.get(l) ?? 0) + 1);
  let onlyB = 0;
  for (const l of lb) {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    else onlyB++;
  }
  const onlyA = [...left.values()].reduce((s, n) => s + n, 0);
  return { path: `${path} (from line ${first + 1}: ${onlyA} line${onlyA === 1 ? '' : 's'} only in the first, ${onlyB} only in the second; ${la.length} vs ${lb.length} lines)`, a: short(la[first]?.trim() ?? '(no line)'), b: short(lb[first]?.trim() ?? '(no line)') };
}

const names = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).map((x) => String(x['name'] ?? x['id'])).sort() : []);
const ref = (v: unknown) => (v && typeof v === 'object' ? String((v as Record<string, unknown>)['name'] ?? '') || undefined : undefined);

/** A source's provisioning policies; none when the source has none or they cannot be read. */
async function policiesOf(t: Transport, id: string): Promise<Record<string, unknown>[]> {
  try {
    const r = await t.request({ method: 'GET', path: `/sources/v1/${id}/provisioning-policies` });
    return Array.isArray(r.data) ? (r.data as Record<string, unknown>[]) : [];
  } catch (e) {
    const st = (e as { status?: number }).status;
    if (st === 404 || st === 400) return [];
    throw e;
  }
}

/** One tenant's objects of a kind, by name, in comparable form. */
export async function snapshot(t: Transport, kind: CompareKind): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const put = (name: unknown, v: unknown) => out.set(String(name), normalize(redactSecrets(v)));
  if (kind === 'sources') for await (const s of pageList(t, '/sources/v1', {})) put(s['name'], s);
  if (kind === 'transforms') for await (const x of pageList(t, '/transforms/v1', {})) if (x['internal'] !== true) put(x['name'], { type: x['type'], attributes: x['attributes'] });
  if (kind === 'identityProfiles') for await (const p of pageList(t, '/identity-profiles/v1', {})) put(p['name'], p);
  if (kind === 'workflows') for await (const w of pageList(t, '/workflows/v1', {})) put(w['name'], w);
  if (kind === 'connectorRules') for await (const r of pageList(t, '/connector-rules/v1', {})) put(r['name'], { type: r['type'], description: r['description'], signature: r['signature'], attributes: r['attributes'], script: canonicalCode((r['sourceCode'] as Record<string, unknown> | undefined)?.['script']) });
  if (kind === 'cloudRules') for (const [name, r] of await exportCloudRules(t)) put(name, { ...r, script: canonicalCode(r.script) });
  if (kind === 'identityAttributes') for await (const x of pageList(t, '/identity-attributes/v1', {})) put(x['name'], x);
  if (kind === 'governanceGroups') for await (const x of pageList(t, '/workgroups/v1', {})) put(x['name'], x);
  if (kind === 'segments') for await (const x of pageList(t, '/segments/v1', {})) put(x['name'], x);
  if (kind === 'sodPolicies') for await (const x of pageList(t, '/sod-policies/v1', {})) put(x['name'], x);
  if (kind === 'passwordPolicies') {
    // An experimental endpoint: ISC refuses it without the X-SailPoint-Experimental header.
    const r = await t.request({ method: 'GET', path: '/password-policies/v1', query: { limit: 250 }, experimental: true });
    const list = Array.isArray(r.data) ? r.data : Array.isArray((r.data as Record<string, unknown>)?.['results']) ? (r.data as Record<string, unknown>)['results'] : [];
    for (const x of list as Record<string, unknown>[]) put(x['name'], x);
  }
  if (kind === 'triggerSubscriptions') for await (const x of pageList(t, '/trigger-subscriptions/v1', {})) put(x['name'] ?? `${x['triggerName'] ?? x['triggerId']}`, x);
  if (kind === 'forms') for await (const x of pageList(t, '/form-definitions/v1', {})) put(x['name'], x);
  if (kind === 'notificationTemplates') for await (const x of pageList(t, '/notification-templates/v1', {})) put(`${x['key'] ?? x['name']} (${String(x['medium'] ?? '').toLowerCase() || 'email'}${x['locale'] ? `, ${x['locale']}` : ''})`, x);
  if (kind === 'provisioningPolicies') {
    for await (const src of pageList(t, '/sources/v1', {})) {
      const id = String(src['id'] ?? '');
      if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
      for (const p of await policiesOf(t, id)) put(`${src['name']} / ${p['usageType'] ?? p['name']}`, p);
    }
  }
  if (kind === 'lifecycleStates') {
    const apNames = new Map<string, string>();
    for await (const ap of pageSearch(t, ['accessprofiles'], '*', { includeNested: false, fields: ['id', 'name'] })) apNames.set(String(ap['id']), String(ap['name']));
    const srcNames = new Map<string, string>();
    for await (const src of pageList(t, '/sources/v1', {})) srcNames.set(String(src['id']), String(src['name']));
    for await (const p of pageList(t, '/identity-profiles/v1', {})) {
      const id = String(p['id'] ?? '');
      if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
      const r = await t.request({ method: 'GET', path: `/identity-profiles/v1/${id}/lifecycle-states` });
      for (const st of Array.isArray(r.data) ? (r.data as Record<string, unknown>[]) : []) {
        // Access profiles and sources by name, so the two tenants' different IDs compare.
        const accountActions = ((st['accountActions'] as Record<string, unknown>[] | undefined) ?? []).map((a) => ({ ...a, sources: ((a['sourceIds'] as unknown[]) ?? []).map((x) => srcNames.get(String(x)) ?? `(unknown source ${x})`), sourceIds: undefined }));
        put(`${p['name']} / ${st['technicalName'] ?? st['name']}`, { ...st, accessProfiles: ((st['accessProfileIds'] as unknown[]) ?? []).map((x) => apNames.get(String(x)) ?? `(unknown access profile ${x})`), accessProfileIds: undefined, accountActions });
      }
    }
  }
  if (kind === 'ruleUsage') {
    // Cloud rules cannot be read with a GET in ISC, so compare where each rule is used: a rule used in one tenant and missing or used elsewhere in the other is a deployment gap.
    const uses = new Map<string, Set<string>>();
    const use = (rule: unknown, where: string) => {
      if (typeof rule !== 'string' || !rule.trim()) return;
      if (!uses.has(rule)) uses.set(rule, new Set());
      uses.get(rule)!.add(where);
    };
    const walk = (v: unknown, where: string, key = '') => {
      if (Array.isArray(v)) {
        for (const x of v) walk(x, where, key);
        return;
      }
      if (typeof v === 'string') {
        if (key === 'nativeRules' || /Rule$/.test(key)) use(v, `${where}: ${key}`);
        return;
      }
      if (!v || typeof v !== 'object') return;
      const o = v as Record<string, unknown>;
      if (String(o['type']).toUpperCase() === 'RULE' && typeof o['name'] === 'string') use(o['name'], `${where}${key ? `: ${key}` : ''}`);
      if (o['type'] === 'rule' && typeof (o['attributes'] as Record<string, unknown> | undefined)?.['name'] === 'string') use((o['attributes'] as Record<string, unknown>)['name'], where);
      // Identity attributes name their cloud rule as { type: 'rule', properties: { ruleName } }.
      if (o['type'] === 'rule' && typeof (o['properties'] as Record<string, unknown> | undefined)?.['ruleName'] === 'string') use((o['properties'] as Record<string, unknown>)['ruleName'], where);
      for (const [k, x] of Object.entries(o)) walk(x, where, k);
    };
    for await (const src of pageList(t, '/sources/v1', {})) {
      walk(src, `Source ${src['name']}`);
      const id = String(src['id'] ?? '');
      if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
      for (const p of await policiesOf(t, id)) walk(p, `Provisioning policy ${src['name']} / ${p['usageType'] ?? p['name']}`);
    }
    for await (const x of pageList(t, '/transforms/v1', {})) walk({ type: x['type'], attributes: x['attributes'] }, `Transform ${x['name']}`);
    for await (const p of pageList(t, '/identity-profiles/v1', {})) walk(p, `Identity profile ${p['name']}`);
    try {
      for await (const x of pageList(t, '/identity-attributes/v1', {})) walk(x, `Identity attribute ${x['name']}`);
    } catch (e) {
      if ((e as { status?: number }).status !== 403) throw e;
    }
    for (const [rule, where] of uses) out.set(rule, { usedBy: [...where].sort() });
  }
  if (kind === 'roles') {
    for await (const r of pageSearch(t, ['roles'], '*', { includeNested: true })) {
      put(r['name'], { description: r['description'], owner: ref(r['owner']), enabled: r['enabled'], requestable: r['requestable'], accessProfiles: names(r['accessProfiles']), entitlements: names(r['entitlements']), tags: r['tags'] });
    }
  }
  if (kind === 'accessProfiles') {
    for await (const p of pageSearch(t, ['accessprofiles'], '*', { includeNested: true })) {
      put(p['name'], { description: p['description'], owner: ref(p['owner']), source: ref(p['source']), enabled: p['enabled'], requestable: p['requestable'], entitlements: names(p['entitlements']), tags: p['tags'] });
    }
  }
  return out;
}

export interface KindComparison {
  kind: CompareKind;
  label: string;
  onlyA: string[];
  onlyB: string[];
  different: { name: string; differences: Difference[] }[];
  same: number;
  error?: string;
}

/** Compares two sets of objects of one kind by name. */
export function compareMaps(kind: CompareKind, label: string, sa: Map<string, unknown>, sb: Map<string, unknown>): KindComparison {
  const onlyA = [...sa.keys()].filter((k) => !sb.has(k)).sort();
  const onlyB = [...sb.keys()].filter((k) => !sa.has(k)).sort();
  const different: KindComparison['different'] = [];
  let same = 0;
  for (const [name, va] of [...sa.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (!sb.has(name)) continue;
    const d = differences(va, sb.get(name));
    if (d.length) different.push({ name, differences: d });
    else same++;
  }
  return { kind, label, onlyA, onlyB, different, same };
}

export async function compareTenants(a: Transport, b: Transport, kinds: CompareKind[], onProgress?: (m: string) => void): Promise<KindComparison[]> {
  const out: KindComparison[] = [];
  for (const { kind, label } of COMPARE_KINDS.filter((k) => kinds.includes(k.kind))) {
    onProgress?.(`Comparing ${label.toLowerCase()}...`);
    try {
      const [sa, sb] = await Promise.all([snapshot(a, kind), snapshot(b, kind)]);
      out.push(compareMaps(kind, label, sa, sb));
    } catch (e) {
      const st = (e as { status?: number }).status;
      out.push({ kind, label, onlyA: [], onlyB: [], different: [], same: 0, error: st === 403 ? 'No permission on one of the tenants.' : (e as Error).message });
    }
  }
  return out;
}
