/**
 * Day-to-day lookups for the help desk and operations: one person on one page,
 * and one source on one page. Read-only.
 */
import { errorPattern } from './patterns.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const q = (v: string) => JSON.stringify(v);
const since = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const byNewest = (a: { created?: string }, b: { created?: string }) => String(b.created ?? '').localeCompare(String(a.created ?? ''));

async function optional<T>(work: () => Promise<T>, fallback: T, notes: string[], what: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? `${what}: no permission with the current sign-in or token.` : `${what}: ${(e as Error).message}`);
    return fallback;
  }
}

async function total(t: Transport, path: string, query: Record<string, string>): Promise<number | null> {
  const res = await t.request({ method: 'GET', path, query: { ...query, limit: 1, offset: 0, count: true } });
  const n = Number(res.headers['x-total-count']);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------- people

export interface PersonMatch {
  id: string;
  name: string;
  username?: string;
  email?: string;
  department?: string;
  lifecycleState?: string;
}

/** People whose name, username or email matches the text (at most 20). */
export async function findPeople(t: Transport, text: string): Promise<PersonMatch[]> {
  const s = text.trim();
  if (s.length < 2) return [];
  const safe = s.replace(/[\\"]/g, ' ').trim();
  const word = /^[\w.@-]+$/.test(safe) ? ` OR name:${safe.toLowerCase()}* OR email:${safe.toLowerCase()}*` : '';
  const query = `name:${q(safe)} OR email:${q(safe)} OR displayName:${q(safe)} OR ${q(safe)}${word}`;
  const needle = s.toLowerCase();
  const out: PersonMatch[] = [];
  for await (const d of pageSearch(t, ['identities'], query, { max: 200, fields: ['id', 'name', 'displayName', 'email', 'attributes'] })) {
    const name = String(d['displayName'] ?? d['name'] ?? d['id']);
    const hay = `${name} ${d['name'] ?? ''} ${d['email'] ?? ''}`.toLowerCase();
    if (!hay.includes(needle)) continue;
    const a = obj(d['attributes']);
    out.push({ id: String(d['id']), name, username: str(d['name']), email: str(d['email']), department: str(a['department']), lifecycleState: str(a['cloudLifecycleState']) });
  }
  const rank = (m: PersonMatch) => (m.username?.toLowerCase() === needle || m.email?.toLowerCase() === needle ? 0 : m.name.toLowerCase().startsWith(needle) ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, 20);
}

export interface PersonDetail {
  id: string;
  name: string;
  username?: string;
  email?: string;
  lifecycleState?: string;
  inactive?: boolean;
  manager?: string;
  identityProfile?: string;
  authoritativeSource?: string;
  processingError?: string;
  created?: string;
  modified?: string;
  attributes: { name: string; value: string }[];
  accounts: { source: string; name: string; disabled: boolean; locked: boolean; privileged: boolean; passwordLastSet?: string; manuallyCorrelated?: boolean }[];
  access: { type: string; name: string; source?: string; privileged: boolean; direct: boolean }[];
  activities: { created?: string; action?: string; status?: string; sources?: string; errors: string[] }[];
  events: { created?: string; name?: string; status?: string; actor?: string }[];
  requests: { created?: string; name?: string; type?: string; state?: string }[];
  /** Plain-language hints for "why can't this person log in / why is access missing". */
  flags: { level: 'bad' | 'warn' | 'info'; text: string }[];
  notes: string[];
}

export async function personDetail(t: Transport, id: string, now = new Date(), days = 30): Promise<PersonDetail> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Invalid identity ID');
  let doc: Record<string, unknown> | undefined;
  for await (const d of pageSearch(t, ['identities'], `id:${q(id)}`, { includeNested: true, max: 50 })) {
    if (d['id'] === id) doc = d;
  }
  if (!doc) throw Object.assign(new Error('Identity not found'), { status: 404 });
  const notes: string[] = [];
  const attrs = obj(doc['attributes']);
  const username = str(doc['name']);
  const accounts = (Array.isArray(doc['accounts']) ? (doc['accounts'] as Record<string, unknown>[]) : []).map((a) => ({
    source: String(obj(a['source'])['name'] ?? '?'),
    name: String(a['name'] ?? a['accountId'] ?? '?'),
    disabled: a['disabled'] === true,
    locked: a['locked'] === true,
    privileged: a['privileged'] === true,
    passwordLastSet: str(a['passwordLastSet']),
    manuallyCorrelated: a['manuallyCorrelated'] === true,
  })).sort((a, b) => a.source.localeCompare(b.source));
  const access = (Array.isArray(doc['access']) ? (doc['access'] as Record<string, unknown>[]) : []).map((a) => ({
    type: String(a['type'] ?? '?'),
    name: String(a['displayName'] ?? a['name'] ?? a['id']),
    source: str(obj(a['source'])['name']),
    privileged: a['privileged'] === true,
    direct: a['standalone'] === true || a['type'] === 'ROLE' || a['type'] === 'ACCESS_PROFILE',
  })).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  const from = since(now, days);
  const activities = await optional(async () => {
    const out: PersonDetail['activities'] = [];
    for await (const a of pageSearch(t, ['accountactivities'], `recipient.id:${q(id)} AND created:>=${from}`, { max: 2000 })) {
      if (obj(a['recipient'])['id'] !== id) continue;
      out.push({ created: str(a['created']), action: str(a['action']), status: str(a['status']), sources: str(a['sources']), errors: Array.isArray(a['errors']) ? (a['errors'] as unknown[]).map(String) : [] });
    }
    return out.sort(byNewest).slice(0, 100);
  }, [], notes, 'Account activities');
  const events = username
    ? await optional(async () => {
        const out: PersonDetail['events'] = [];
        for await (const e of pageSearch(t, ['events'], `target.name:${q(username)} AND created:>=${from}`, { max: 2000 })) {
          if (obj(e['target'])['name'] !== username) continue;
          out.push({ created: str(e['created']), name: str(e['name']), status: str(e['status']), actor: str(obj(e['actor'])['name']) });
        }
        return out.sort(byNewest).slice(0, 100);
      }, [], notes, 'Audit events')
    : [];
  const requests = await optional(async () => {
    const out: PersonDetail['requests'] = [];
    for await (const r of pageList(t, '/access-request-status/v1', { 'requested-for': id }, { max: 500 })) {
      if (obj(r['requestedFor'])['id'] !== id) continue;
      out.push({ created: str(r['created']), name: str(r['name']), type: str(r['type']), state: str(r['state']) });
    }
    return out.sort(byNewest).slice(0, 50);
  }, [], notes, 'Access requests');

  const flags: PersonDetail['flags'] = [];
  const lc = str(attrs['cloudLifecycleState']);
  const proc = obj(doc['processingDetails']);
  if (doc['inactive'] === true || /inactive|terminat|disabled|leaver/i.test(lc ?? '')) flags.push({ level: 'bad', text: `The identity is ${lc ?? 'inactive'}: accounts are expected to be disabled.` });
  if (doc['processingState']) flags.push({ level: 'bad', text: `ISC could not process this identity: ${str(proc['message']) ?? doc['processingState']}.` });
  const locked = accounts.filter((a) => a.locked);
  if (locked.length) flags.push({ level: 'bad', text: `Locked account${locked.length > 1 ? 's' : ''}: ${locked.map((a) => `${a.source} (${a.name})`).join(', ')}.` });
  const disabled = accounts.filter((a) => a.disabled);
  if (disabled.length && !(doc['inactive'] === true)) flags.push({ level: 'warn', text: `Disabled account${disabled.length > 1 ? 's' : ''}: ${disabled.map((a) => a.source).join(', ')}.` });
  const failed = activities.filter((a) => a.errors.length || /fail|error/i.test(a.status ?? ''));
  if (failed.length) flags.push({ level: 'bad', text: `${failed.length} provisioning change${failed.length > 1 ? 's' : ''} failed in the last ${days} days. Latest: ${failed[0]!.action ?? 'change'} on ${failed[0]!.sources ?? 'a source'}${failed[0]!.errors[0] ? `: ${failed[0]!.errors[0]}` : ''}.` });
  const pending = requests.filter((r) => /EXECUTING|PENDING/i.test(r.state ?? ''));
  if (pending.length) flags.push({ level: 'info', text: `${pending.length} access request${pending.length > 1 ? 's' : ''} still in progress.` });
  if (!doc['manager']) flags.push({ level: 'warn', text: 'No manager: approvals and reviews that go to the manager will not reach anyone.' });
  if (!doc['email']) flags.push({ level: 'warn', text: 'No email address: notifications cannot reach this identity.' });
  if (!flags.length) flags.push({ level: 'info', text: 'Nothing unusual found.' });

  return {
    id,
    name: String(doc['displayName'] ?? username ?? id),
    username,
    email: str(doc['email']),
    lifecycleState: lc,
    inactive: doc['inactive'] === true,
    manager: str(obj(doc['manager'])['displayName']) ?? str(obj(doc['manager'])['name']),
    identityProfile: str(obj(doc['identityProfile'])['name']),
    authoritativeSource: str(obj(doc['source'])['name']),
    processingError: str(proc['message']),
    created: str(doc['created']),
    modified: str(doc['modified']),
    attributes: Object.entries(attrs)
      .filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object')
      .map(([name, v]) => ({ name, value: String(v) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    accounts,
    access,
    activities,
    events,
    requests,
    flags,
    notes,
  };
}

// ---------------------------------------------------------------- sources

export interface AggregationRun {
  created?: string;
  name?: string;
  status?: string;
  errors?: string;
}

export interface SourceOverview {
  id: string;
  name: string;
  type?: string;
  status?: string;
  healthy: boolean;
  owner?: string;
  authoritative: boolean;
  lastAggregation?: AggregationRun;
  lastSuccess?: string;
}

const healthyStatus = (s: unknown) => !/ERROR|FAILURE/i.test(String(s ?? ''));

async function aggregationRuns(t: Transport, from: string, sourceName?: string): Promise<Map<string, AggregationRun[]>> {
  const runs = new Map<string, AggregationRun[]>();
  const query = `operation:AGGREGATE AND created:>=${from}${sourceName ? ` AND attributes.sourceName:${q(sourceName)}` : ''}`;
  for await (const e of pageSearch(t, ['events'], query, { max: 20_000, fields: ['created', 'name', 'status', 'technicalName', 'attributes'] })) {
    const tn = String(e['technicalName'] ?? '');
    if (!tn.includes('_AGGREGATE_') || /STARTED/.test(tn)) continue;
    const a = obj(e['attributes']);
    const name = str(a['sourceName']);
    if (!name || (sourceName && name.toLowerCase() !== sourceName.toLowerCase())) continue;
    const list = runs.get(name.toLowerCase()) ?? [];
    list.push({ created: str(e['created']), name: str(e['name']), status: str(e['status']), errors: a['errors'] === undefined ? undefined : typeof a['errors'] === 'string' ? a['errors'] : JSON.stringify(a['errors']) });
    runs.set(name.toLowerCase(), list);
  }
  for (const list of runs.values()) list.sort(byNewest);
  return runs;
}

/** Every source with its connection status and its last aggregation (from the last `days` days of audit events). */
export async function sourcesOverview(t: Transport, now = new Date(), days = 7): Promise<{ sources: SourceOverview[]; notes: string[] }> {
  const notes: string[] = [];
  const runs = await optional(() => aggregationRuns(t, since(now, days)), new Map<string, AggregationRun[]>(), notes, 'Aggregation history');
  const out: SourceOverview[] = [];
  for await (const s of pageList(t, '/sources/v1', {})) {
    const name = String(s['name'] ?? s['id']);
    const r = runs.get(name.toLowerCase()) ?? [];
    out.push({
      id: String(s['id']),
      name,
      type: str(s['type']),
      status: str(s['status']),
      healthy: healthyStatus(s['status']),
      owner: str(obj(s['owner'])['name']),
      authoritative: s['authoritative'] === true,
      lastAggregation: r[0],
      lastSuccess: r.find((x) => x.status === 'PASSED')?.created,
    });
  }
  out.sort((a, b) => Number(a.healthy) - Number(b.healthy) || a.name.localeCompare(b.name));
  return { sources: out, notes };
}

export interface SourceDetail {
  source: SourceOverview & { description?: string; connector?: string; created?: string; modified?: string };
  counts: { accounts: number | null; uncorrelated: number | null; entitlements: number | null; entitlementsWithoutOwner: number | null };
  aggregations: AggregationRun[];
  errors: { created?: string; action?: string; person?: string; error: string }[];
  causes: { cause: string; count: number }[];
  /** What depends on this source. */
  usedBy: { identityProfiles: { name: string; how: string }[]; accessProfiles: number | null; mappedAttributes: number };
  notes: string[];
}

export async function sourceDetail(t: Transport, id: string, now = new Date(), days = 30): Promise<SourceDetail> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Invalid source ID');
  let s: Record<string, unknown> | undefined;
  for await (const x of pageList(t, '/sources/v1', {})) if (x['id'] === id) s = x;
  if (!s) throw Object.assign(new Error('Source not found'), { status: 404 });
  const notes: string[] = [];
  const name = String(s['name'] ?? id);
  const accounts = await optional(() => total(t, '/accounts/v1', { filters: `sourceId eq ${q(id)}` }), null, notes, 'Account count');
  const uncorrelated = await optional(() => total(t, '/accounts/v1', { filters: `sourceId eq ${q(id)} and uncorrelated eq true` }), null, notes, 'Uncorrelated count');
  const ents = await optional(async () => {
    let n = 0;
    let noOwner = 0;
    for await (const e of pageList(t, '/entitlements/v1', { filters: `source.id eq ${q(id)}` }, { max: 50_000 })) {
      n++;
      if (!e['owner']) noOwner++;
    }
    return { n, noOwner };
  }, null, notes, 'Entitlements');
  const runs = await optional(() => aggregationRuns(t, since(now, days), name), new Map<string, AggregationRun[]>(), notes, 'Aggregation history');
  const aggregations = (runs.get(name.toLowerCase()) ?? []).slice(0, 100);
  const errors = await optional(async () => {
    const out: SourceDetail['errors'] = [];
    for await (const a of pageSearch(t, ['accountactivities'], `sources:${q(name)} AND created:>=${since(now, 7)}`, { max: 5000 })) {
      const srcs = String(a['sources'] ?? '');
      if (!srcs.toLowerCase().split(/\s*,\s*/).includes(name.toLowerCase())) continue;
      for (const err of Array.isArray(a['errors']) ? (a['errors'] as unknown[]) : []) {
        out.push({ created: str(a['created']), action: str(a['action']), person: str(obj(a['recipient'])['name']), error: typeof err === 'string' ? err : JSON.stringify(err) });
      }
    }
    return out.sort(byNewest);
  }, [], notes, 'Provisioning errors');
  const usedBy: SourceDetail['usedBy'] = { identityProfiles: [], accessProfiles: null, mappedAttributes: 0 };
  await optional(async () => {
    for await (const p of pageList(t, '/identity-profiles/v1', {})) {
      const auth = obj(p['authoritativeSource']);
      const transforms = (obj(p['identityAttributeConfig'])['attributeTransforms'] as unknown[] | undefined) ?? [];
      const mapped = transforms.filter((x) => {
        const j = JSON.stringify(x);
        return j.includes(`"sourceName":${JSON.stringify(name)}`) || j.includes(`"sourceId":${JSON.stringify(id)}`);
      }).length;
      usedBy.mappedAttributes += mapped;
      if (auth['id'] === id) usedBy.identityProfiles.push({ name: String(p['name']), how: 'authoritative source' });
      else if (mapped) usedBy.identityProfiles.push({ name: String(p['name']), how: `${mapped} attribute mapping${mapped > 1 ? 's' : ''}` });
    }
  }, undefined, notes, 'Identity profiles');
  usedBy.accessProfiles = await optional(async () => {
    let n = 0;
    for await (const ap of pageSearch(t, ['accessprofiles'], `source.id:${q(id)}`, { fields: ['id', 'source'] })) if (obj(ap['source'])['id'] === id) n++;
    return n;
  }, null, notes, 'Access profiles');
  const causeMap = new Map<string, number>();
  for (const e of errors) {
    const c = errorPattern(e.error);
    causeMap.set(c, (causeMap.get(c) ?? 0) + 1);
  }
  return {
    source: {
      id,
      name,
      type: str(s['type']),
      status: str(s['status']),
      healthy: healthyStatus(s['status']),
      owner: str(obj(s['owner'])['name']),
      authoritative: s['authoritative'] === true,
      description: str(s['description']),
      connector: str(s['connectorName']) ?? str(s['connector']),
      created: str(s['created']),
      modified: str(s['modified']),
      lastAggregation: aggregations[0],
      lastSuccess: aggregations.find((x) => x.status === 'PASSED')?.created,
    },
    counts: { accounts, uncorrelated, entitlements: ents?.n ?? null, entitlementsWithoutOwner: ents?.noOwner ?? null },
    aggregations,
    errors: errors.slice(0, 200),
    usedBy,
    causes: [...causeMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([cause, count]) => ({ cause, count })),
    notes,
  };
}
