/**
 * Role tools: read a role's membership criteria, evaluate criteria against
 * identities, compare roles side by side, and preview who would gain or lose
 * a role if its criteria changed. Everything here only reads.
 */
import { pageList, pageSearch, type Transport } from './transport.js';
import type { Cell, ReportResult } from './types.js';

export interface CriteriaKey {
  type: 'IDENTITY' | 'ACCOUNT' | 'ENTITLEMENT';
  property: string;
  sourceId?: string | null;
}

/** ISC role membership criteria (up to three levels: AND/OR groups with comparisons). */
export interface Criteria {
  operation: string;
  key?: CriteriaKey | null;
  stringValue?: string | null;
  children?: Criteria[] | null;
}

export interface RoleInfo {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  enabled?: boolean;
  requestable?: boolean;
  membershipType?: string;
  criteria?: Criteria | null;
  criteriaText: string;
  /** The criteria exactly as ISC returned them, for the "as ISC returned it" view. */
  rawCriteria?: unknown;
  accessProfiles: { id: string; name: string }[];
  entitlements: { id: string; name: string }[];
}

const GROUP_OPS = new Set(['AND', 'OR']);
export const LEAF_OPS = ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'DOES_NOT_CONTAIN', 'STARTS_WITH', 'ENDS_WITH', 'GREATER_THAN', 'LESS_THAN', 'GREATER_THAN_EQUALS', 'LESS_THAN_EQUALS'];
const OP_TEXT: Record<string, string> = {
  EQUALS: 'is',
  NOT_EQUALS: 'is not',
  CONTAINS: 'contains',
  DOES_NOT_CONTAIN: 'does not contain',
  STARTS_WITH: 'starts with',
  ENDS_WITH: 'ends with',
  GREATER_THAN: '>',
  LESS_THAN: '<',
  GREATER_THAN_EQUALS: '≥',
  LESS_THAN_EQUALS: '≤',
};

/** Problems that would make the criteria impossible to evaluate (empty when fine). */
export function criteriaProblems(c: unknown, path = 'criteria', depth = 1): string[] {
  if (!c || typeof c !== 'object') return [`${path}: missing`];
  const o = c as Criteria;
  if (GROUP_OPS.has(o.operation)) {
    if (depth > 3) return [`${path}: ISC allows at most three levels`];
    if (!Array.isArray(o.children) || o.children.length === 0) return [`${path}: an ${o.operation} group needs at least one condition`];
    return o.children.flatMap((x, i) => criteriaProblems(x, `${path}.children[${i}]`, depth + 1));
  }
  const p: string[] = [];
  if (!LEAF_OPS.includes(o.operation)) p.push(`${path}.operation: must be AND, OR or one of ${LEAF_OPS.join(', ')}`);
  if (!o.key || !['IDENTITY', 'ACCOUNT', 'ENTITLEMENT'].includes(o.key.type)) p.push(`${path}.key.type: must be IDENTITY, ACCOUNT or ENTITLEMENT`);
  else {
    if (!o.key.property) p.push(`${path}.key.property: required`);
    if (o.key.type !== 'IDENTITY' && !o.key.sourceId) p.push(`${path}.key.sourceId: required for ${o.key.type}`);
  }
  if (typeof o.stringValue !== 'string') p.push(`${path}.stringValue: required`);
  return p;
}

const NEGATIVE = new Set(['NOT_EQUALS', 'DOES_NOT_CONTAIN']);
const attrName = (property: string) => property.replace(/^attribute\./, '');

const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'number' || typeof v === 'boolean' ? [String(v)] : Array.isArray(v) ? v.filter((x) => typeof x === 'string' || typeof x === 'number').map(String) : []);

/**
 * The value or values a comparison tests against. ISC documents "stringValue"; some tenants return
 * the value under another name, so the usual alternatives are tried, and then any other text field
 * of the comparison.
 */
export function leafValues(c: Record<string, unknown>): string[] {
  for (const name of ['stringValue', 'value', 'values', 'stringValues']) {
    const found = texts(c[name]).filter((x) => x !== '');
    if (found.length) return found;
  }
  for (const [name, v] of Object.entries(c)) {
    if (name === 'operation' || name === 'key' || name === 'children') continue;
    const found = texts(v).filter((x) => x !== '');
    if (found.length) return found;
  }
  return [];
}

/**
 * Criteria as the rest of the tool expects them: every comparison has its value in stringValue.
 * A comparison with several values becomes a group: any of them for "is", none of them for "is not".
 */
export function normalizeCriteria(c: Criteria | null | undefined): Criteria | null {
  if (!c) return null;
  if (GROUP_OPS.has(c.operation)) return { operation: c.operation, children: (c.children ?? []).map((x) => normalizeCriteria(x)).filter((x): x is Criteria => x !== null) };
  const values = leafValues(c as unknown as Record<string, unknown>);
  const leaf = (v: string): Criteria => ({ operation: c.operation, key: c.key ?? null, stringValue: v });
  if (values.length > 1) return { operation: NEGATIVE.has(c.operation) ? 'AND' : 'OR', children: values.map(leaf) };
  return leaf(values[0] ?? '');
}

/** A readable sentence, e.g. (department is "Finance" AND location is "NYC") OR has entitlement ... */
export function describeCriteria(c: Criteria | null | undefined, sourceNames: Map<string, string> = new Map(), top = true): string {
  if (!c) return 'No membership criteria';
  if (GROUP_OPS.has(c.operation)) {
    const parts = (c.children ?? []).map((x) => describeCriteria(x, sourceNames, false));
    const text = parts.join(` ${c.operation} `);
    return top || parts.length < 2 ? text : `(${text})`;
  }
  const k = c.key;
  const op = OP_TEXT[c.operation] ?? c.operation;
  const v = c.stringValue ? JSON.stringify(c.stringValue) : '(no value)';
  if (!k) return `? ${op} ${v}`;
  const src = k.sourceId ? sourceNames.get(k.sourceId) ?? k.sourceId : '';
  if (k.type === 'IDENTITY') return `${attrName(k.property)} ${op} ${v}`;
  if (k.type === 'ACCOUNT') return `${src} account ${attrName(k.property)} ${op} ${v}`;
  return `${src} entitlement ${attrName(k.property)} ${op} ${v}`;
}

function compare(op: string, actual: unknown, wanted: string): boolean {
  if (actual === undefined || actual === null) return false;
  const a = String(actual).toLowerCase();
  const w = wanted.toLowerCase();
  switch (op) {
    case 'EQUALS':
    case 'NOT_EQUALS':
      return a === w;
    case 'CONTAINS':
    case 'DOES_NOT_CONTAIN':
      return a.includes(w);
    case 'STARTS_WITH':
      return a.startsWith(w);
    case 'ENDS_WITH':
      return a.endsWith(w);
    default: {
      const na = Number(actual);
      const nw = Number(wanted);
      const [x, y] = Number.isFinite(na) && Number.isFinite(nw) && String(actual).trim() !== '' ? [na, nw] : [a, w];
      if (op === 'GREATER_THAN') return x > y;
      if (op === 'LESS_THAN') return x < y;
      if (op === 'GREATER_THAN_EQUALS') return x >= y;
      if (op === 'LESS_THAN_EQUALS') return x <= y;
      return false;
    }
  }
}

/** Accounts by identity ID, then by source ID, for ACCOUNT criteria. */
export type AccountIndex = Map<string, Map<string, Record<string, unknown>[]>>;

/** True when the identity meets the criteria. Values are compared ignoring case, like ISC. */
export function evaluateCriteria(c: Criteria, identity: Record<string, unknown>, accounts?: AccountIndex): boolean {
  if (c.operation === 'AND') return (c.children ?? []).every((x) => evaluateCriteria(x, identity, accounts));
  if (c.operation === 'OR') return (c.children ?? []).some((x) => evaluateCriteria(x, identity, accounts));
  const k = c.key;
  if (!k) return false;
  const wanted = c.stringValue ?? '';
  let values: unknown[] = [];
  if (k.type === 'IDENTITY') {
    const name = attrName(k.property);
    const attrs = (identity['attributes'] as Record<string, unknown> | undefined) ?? {};
    const v = name in attrs ? attrs[name] : identity[name];
    values = Array.isArray(v) ? v : [v];
  } else if (k.type === 'ENTITLEMENT') {
    const attr = attrName(k.property).toLowerCase();
    const access = Array.isArray(identity['access']) ? (identity['access'] as Record<string, unknown>[]) : [];
    values = access
      .filter((a) => a['type'] === 'ENTITLEMENT' && (a['source'] as { id?: string } | undefined)?.id === k.sourceId && (!a['attribute'] || String(a['attribute']).toLowerCase() === attr))
      .map((a) => a['value'] ?? a['name']);
  } else {
    const name = attrName(k.property);
    const list = accounts?.get(String(identity['id']))?.get(k.sourceId ?? '') ?? [];
    values = list.flatMap((acc) => {
      const v = (acc['attributes'] as Record<string, unknown> | undefined)?.[name];
      return Array.isArray(v) ? v : [v];
    });
  }
  const any = values.some((v) => compare(c.operation, v, wanted));
  return NEGATIVE.has(c.operation) ? !any : any;
}

function walkKeys(c: Criteria | null | undefined, out: CriteriaKey[] = []): CriteriaKey[] {
  if (!c) return out;
  if (c.key) out.push(c.key);
  for (const x of c.children ?? []) walkKeys(x, out);
  return out;
}

/** Reads accounts of the sources that ACCOUNT criteria refer to. */
export async function accountIndexFor(t: Transport, criteria: (Criteria | null | undefined)[], onProgress?: (m: string) => void): Promise<AccountIndex> {
  const sources = [...new Set(criteria.flatMap((c) => walkKeys(c)).filter((k) => k.type === 'ACCOUNT' && k.sourceId).map((k) => k.sourceId!))];
  const index: AccountIndex = new Map();
  for (const sourceId of sources) {
    let n = 0;
    for await (const acc of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(sourceId)}` }, { withCount: true })) {
      const id = acc['identityId'];
      if (typeof id !== 'string') continue;
      let bySource = index.get(id);
      if (!bySource) index.set(id, (bySource = new Map()));
      const list = bySource.get(sourceId) ?? [];
      list.push(acc);
      bySource.set(sourceId, list);
      if (++n % 10_000 === 0) onProgress?.(`Accounts read: ${n.toLocaleString('en-US')}`);
    }
  }
  return index;
}

export async function sourceNameMap(t: Transport): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  try {
    for await (const s of pageList(t, '/sources/v1', {})) m.set(String(s['id']), String(s['name'] ?? s['id']));
  } catch {
    // Names are only for display; IDs are shown when sources cannot be read.
  }
  return m;
}

/** Reads one role with its membership criteria and access. */
export async function getRole(t: Transport, id: string, sourceNames?: Map<string, string>): Promise<RoleInfo> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Invalid role ID');
  const res = await t.request({ method: 'GET', path: `/roles/v1/${id}` });
  const r = res.data as Record<string, unknown>;
  const membership = r['membership'] as { type?: string; criteria?: Criteria | null } | null | undefined;
  const ref = (x: unknown) => (Array.isArray(x) ? (x as { id: string; name?: string }[]).map((y) => ({ id: y.id, name: y.name ?? y.id })) : []);
  return {
    id: String(r['id'] ?? id),
    name: String(r['name'] ?? id),
    description: typeof r['description'] === 'string' ? r['description'] : undefined,
    owner: (r['owner'] as { name?: string } | null | undefined)?.name,
    enabled: r['enabled'] as boolean | undefined,
    requestable: r['requestable'] as boolean | undefined,
    membershipType: membership?.type ?? undefined,
    criteria: membership?.type === 'STANDARD' ? normalizeCriteria(membership.criteria) : null,
    criteriaText: membership?.type === 'IDENTITY_LIST' ? 'A fixed list of identities' : describeCriteria(normalizeCriteria(membership?.criteria), sourceNames),
    rawCriteria: membership?.type === 'STANDARD' ? membership.criteria ?? null : null,
    accessProfiles: ref(r['accessProfiles']),
    entitlements: ref(r['entitlements']),
  };
}

export function tableResult(name: string, columns: string[], rows: Cell[][], started: number, warnings: string[] = []): ReportResult {
  return {
    definition: { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name, from: { dataset: 'identities' }, columns: columns.map((c) => ({ field: c, label: c })) },
    params: {},
    columns: columns.map((c) => ({ field: c, label: c, format: 'text' as const })),
    rows,
    generatedAt: new Date().toISOString(),
    stats: { fetched: {}, rows: rows.length, truncated: false, durationMs: Date.now() - started },
    warnings,
  };
}

// ---------------------------------------------------------------- compare

export interface RoleComparison {
  roles: (RoleInfo & { members: number; effectiveEntitlements: number })[];
  /** One row per access item: which roles grant it, directly or through an access profile. */
  items: { type: 'Access profile' | 'Entitlement'; id: string; name: string; source?: string; via: string[]; inRole: boolean[] }[];
  /** Shared entitlements divided by all entitlements of the two roles (first two roles). */
  similarity?: number;
  members: { inAll: number; only: number[] };
  table: ReportResult;
}

export async function compareRoles(t: Transport, ids: string[], onProgress?: (m: string) => void): Promise<RoleComparison> {
  const started = Date.now();
  if (ids.length < 2) throw new Error('Pick at least two roles to compare.');
  if (ids.length > 6) throw new Error('Compare at most six roles at a time.');
  onProgress?.('Reading the roles...');
  const names = await sourceNameMap(t);
  const roles: RoleInfo[] = [];
  for (const id of ids) roles.push(await getRole(t, id, names));
  // Entitlements of the access profiles in these roles.
  const apIds = [...new Set(roles.flatMap((r) => r.accessProfiles.map((a) => a.id)))];
  const apEnts = new Map<string, { id: string; name: string; source?: string }[]>();
  if (apIds.length) {
    onProgress?.('Reading their access profiles...');
    const q = `id:(${apIds.map((x) => JSON.stringify(x)).join(' OR ')})`;
    for await (const ap of pageSearch(t, ['accessprofiles'], q, { includeNested: true })) {
      if (!apIds.includes(String(ap['id']))) continue;
      const ents = Array.isArray(ap['entitlements']) ? (ap['entitlements'] as Record<string, unknown>[]) : [];
      apEnts.set(String(ap['id']), ents.map((e) => ({ id: String(e['id']), name: String(e['name'] ?? e['value'] ?? e['id']), source: (e['source'] as { name?: string } | undefined)?.name ?? (ap['source'] as { name?: string } | undefined)?.name })));
    }
  }
  type Item = RoleComparison['items'][number];
  const items = new Map<string, Item>();
  const put = (type: Item['type'], id: string, name: string, source: string | undefined, roleIndex: number, via?: string) => {
    const key = `${type}:${id}`;
    let it = items.get(key);
    if (!it) items.set(key, (it = { type, id, name, source, via: [], inRole: roles.map(() => false) }));
    it.inRole[roleIndex] = true;
    if (via && !it.via.includes(via)) it.via.push(via);
    if (!it.source && source) it.source = source;
  };
  roles.forEach((r, i) => {
    for (const ap of r.accessProfiles) {
      put('Access profile', ap.id, ap.name, undefined, i);
      for (const e of apEnts.get(ap.id) ?? []) put('Entitlement', e.id, e.name, e.source, i, ap.name);
    }
    for (const e of r.entitlements) put('Entitlement', e.id, e.name, undefined, i, 'directly');
  });
  // Members of each role.
  const memberSets: Set<string>[] = [];
  for (const r of roles) {
    onProgress?.(`Counting members of ${r.name}...`);
    const s = new Set<string>();
    for await (const doc of pageSearch(t, ['identities'], `@access(id:${JSON.stringify(r.id)})`, { includeNested: true, fields: ['id', 'access'] })) {
      const access = Array.isArray(doc['access']) ? (doc['access'] as { id?: string }[]) : [];
      if (access.some((a) => a.id === r.id)) s.add(String(doc['id']));
    }
    memberSets.push(s);
  }
  const inAll = [...memberSets[0]!].filter((id) => memberSets.every((s) => s.has(id))).length;
  const only = memberSets.map((s, i) => [...s].filter((id) => memberSets.every((o, j) => j === i || !o.has(id))).length);
  const list = [...items.values()].sort((a, b) => {
    const ca = a.inRole.filter(Boolean).length;
    const cb = b.inRole.filter(Boolean).length;
    return cb - ca || a.type.localeCompare(b.type) || a.name.localeCompare(b.name);
  });
  const ents = list.filter((x) => x.type === 'Entitlement');
  const a = ents.filter((x) => x.inRole[0]).length;
  const b = ents.filter((x) => x.inRole[1]).length;
  const both = ents.filter((x) => x.inRole[0] && x.inRole[1]).length;
  const similarity = a + b - both > 0 ? both / (a + b - both) : undefined;
  const columns = ['Type', 'Access', 'Source', ...roles.map((r) => r.name), 'In every role', 'Granted through'];
  const rows: Cell[][] = list.map((x) => [x.type, x.name, x.source ?? null, ...x.inRole.map((v) => (v ? 'Yes' : 'No')), x.inRole.every(Boolean) ? 'Yes' : 'No', x.via.join(', ') || null]);
  return {
    roles: roles.map((r, i) => ({ ...r, members: memberSets[i]!.size, effectiveEntitlements: ents.filter((x) => x.inRole[i]).length })),
    items: list,
    similarity,
    members: { inAll, only },
    table: tableResult(`Role comparison: ${roles.map((r) => r.name).join(' vs ')}`, columns, rows, started),
  };
}

// ---------------------------------------------------------------- impact

export interface ImpactPerson {
  change: 'gain' | 'lose' | 'keep-other';
  id: string;
  name: string;
  username?: string;
  email?: string;
  department?: string;
  lifecycleState?: string;
  manager?: string;
}

export interface RoleImpact {
  role?: { id: string; name: string; currentCriteria: string };
  newCriteria: string;
  identitiesChecked: number;
  holdersNow: number;
  matchNew: number;
  gain: number;
  lose: number;
  /** Hold the role now, match neither the current nor the new criteria: they got it another way (request, assignment). */
  keepOther: number;
  people: ImpactPerson[];
  table: ReportResult;
  warnings: string[];
  /** Each condition on its own: how many match, how many have the attribute at all, and its most common values. */
  conditions: ConditionStat[];
}

export interface ConditionStat {
  text: string;
  type: CriteriaKey['type'] | 'GROUP';
  matches: number;
  /** Identities with any value for this attribute (identity attributes only). */
  withValue: number | null;
  topValues: { value: string; count: number }[];
}

function leaves(c: Criteria | null | undefined, out: Criteria[] = []): Criteria[] {
  if (!c) return out;
  if (c.operation === 'AND' || c.operation === 'OR') for (const x of c.children ?? []) leaves(x, out);
  else out.push(c);
  return out;
}

/**
 * Who would gain or lose a role if its membership criteria became `criteria`.
 * Without a role ID, it shows who a new role with these criteria would go to.
 */
export async function roleImpact(t: Transport, input: { roleId?: string; criteria: Criteria }, onProgress?: (m: string) => void): Promise<RoleImpact> {
  const started = Date.now();
  const problems = criteriaProblems(input.criteria);
  if (problems.length) throw Object.assign(new Error('The criteria are not complete'), { problems });
  const names = await sourceNameMap(t);
  const role = input.roleId ? await getRole(t, input.roleId, names) : undefined;
  const current = role?.criteria ?? null;
  const warnings: string[] = [];
  if (role && role.membershipType === 'IDENTITY_LIST') warnings.push('This role is given to a fixed list of identities today, not by criteria.');
  if (walkKeys(input.criteria).concat(walkKeys(current)).some((k) => k.type === 'ACCOUNT')) {
    onProgress?.('Reading accounts for the account conditions...');
  }
  const accounts = await accountIndexFor(t, [input.criteria, current], onProgress);
  const people: ImpactPerson[] = [];
  const leafList = leaves(input.criteria);
  const stats = leafList.map((l) => ({ matches: 0, withValue: 0, values: new Map<string, number>() }));
  let checked = 0;
  let holders = 0;
  let matchNew = 0;
  // Only what the criteria and the result read; a criterion may name a field outside "attributes".
  const named = [...leafList, ...(current ? leaves(current) : [])].filter((l) => l.key?.type === 'IDENTITY').map((l) => attrName(l.key!.property)).filter((n) => /^[A-Za-z0-9_]+$/.test(n));
  const fields = [...new Set(['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'manager', 'access', ...named])];
  for await (const doc of pageSearch(t, ['identities'], '*', { includeNested: true, fields })) {
    checked++;
    if (checked % 2000 === 0) onProgress?.(`Identities checked: ${checked.toLocaleString('en-US')}`);
    const access = Array.isArray(doc['access']) ? (doc['access'] as { id?: string }[]) : [];
    const has = role ? access.some((a) => a.id === role.id) : false;
    const before = current ? evaluateCriteria(current, doc, accounts) : false;
    const after = evaluateCriteria(input.criteria, doc, accounts);
    if (has) holders++;
    if (after) matchNew++;
    leafList.forEach((leaf, i) => {
      const st = stats[i]!;
      if (evaluateCriteria(leaf, doc, accounts)) st.matches++;
      if (leaf.key?.type === 'IDENTITY') {
        const name = attrName(leaf.key.property);
        const attrs = (doc['attributes'] as Record<string, unknown> | undefined) ?? {};
        const v = name in attrs ? attrs[name] : doc[name];
        if (v !== undefined && v !== null && v !== '') {
          st.withValue++;
          const key = String(Array.isArray(v) ? v.join(', ') : v);
          if (st.values.size < 2000 || st.values.has(key)) st.values.set(key, (st.values.get(key) ?? 0) + 1);
        }
      }
    });
    let change: ImpactPerson['change'] | undefined;
    if (after && !has) change = 'gain';
    else if (has && before && !after) change = 'lose';
    else if (has && !before && !after) change = 'keep-other';
    if (!change) continue;
    const attrs = (doc['attributes'] as Record<string, unknown> | undefined) ?? {};
    people.push({
      change,
      id: String(doc['id']),
      name: String(doc['displayName'] ?? doc['name'] ?? doc['id']),
      username: doc['name'] as string | undefined,
      email: doc['email'] as string | undefined,
      department: attrs['department'] as string | undefined,
      lifecycleState: attrs['cloudLifecycleState'] as string | undefined,
      manager: (doc['manager'] as { displayName?: string; name?: string } | null | undefined)?.displayName,
    });
  }
  const conditions: ConditionStat[] = leafList.map((leaf, i) => {
    const st = stats[i]!;
    const identity = leaf.key?.type === 'IDENTITY';
    return {
      text: describeCriteria(leaf, names),
      type: leaf.key?.type ?? 'GROUP',
      matches: st.matches,
      withValue: identity ? st.withValue : null,
      topValues: [...st.values.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([value, count]) => ({ value, count })),
    };
  });
  for (const c of conditions) {
    if (c.type === 'IDENTITY' && c.withValue === 0) {
      warnings.push(`No identity has a value for "${c.text.split(' ')[0]}" in ISC search. Check the attribute's exact name (upper and lower case matter), and that it is marked searchable in ISC (on the Identity Attributes page of the ISC admin console); attributes that are not searchable cannot be checked here.`);
    } else if (c.matches === 0 && c.topValues.length) {
      warnings.push(`Nobody matches ${c.text}. Most common values in your tenant: ${c.topValues.slice(0, 5).map((v) => `"${v.value}" (${v.count.toLocaleString('en-US')})`).join(', ')}.`);
    }
  }
  if (role && holders === 0) warnings.push('Nobody holds this role in ISC search right now, so nobody can lose it.');
  const order = { lose: 0, gain: 1, 'keep-other': 2 };
  people.sort((a, b) => order[a.change] - order[b.change] || a.name.localeCompare(b.name));
  const label = { gain: 'Would gain the role', lose: 'Would lose the role', 'keep-other': 'Keeps it (not given by criteria)' };
  const rows: Cell[][] = people.map((p) => [label[p.change], p.name, p.username ?? null, p.email ?? null, p.department ?? null, p.lifecycleState ?? null, p.manager ?? null]);
  const count = (c: ImpactPerson['change']) => people.filter((p) => p.change === c).length;
  return {
    role: role && { id: role.id, name: role.name, currentCriteria: role.criteriaText },
    newCriteria: describeCriteria(input.criteria, names),
    identitiesChecked: checked,
    holdersNow: holders,
    matchNew,
    gain: count('gain'),
    lose: count('lose'),
    keepOther: count('keep-other'),
    people,
    warnings,
    conditions,
    table: tableResult(`Role change preview: ${role?.name ?? 'new role'}`, ['Change', 'Identity', 'Username', 'Email', 'Department', 'Lifecycle state', 'Manager'], rows, started, warnings),
  };
}
