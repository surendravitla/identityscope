/**
 * 0.24.0: the access model and the plumbing around it. Read-only
 * (GET and POST /search/v1 only).
 *
 * - accessOutsideModel: entitlements people hold directly, not through a role or access profile.
 * - roleComposition: every role, its access profiles and their entitlements, as one flat table.
 * - aggregationSafety: delete thresholds, failed or skipped aggregations, sudden account drops.
 * - serviceAccounts: machine accounts without an owner, with an owner who left, or unused.
 * - multipleAccounts: people with more than one account on the same source.
 * - passwordFailures: password changes and syncs that failed, per source.
 * - reassignedReviews: certifications passed on to someone else.
 */
import { median, peopleById } from './operations-watch.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : String((e as Error).message ?? e).split('\n')[0]);
const isActive = (d: Record<string, unknown>) => d['inactive'] !== true && !LEFT.test(String(obj(d['attributes'])['cloudLifecycleState'] ?? ''));

// ------------------------------------------------------------ access outside the model

export interface OutsideModel {
  totals: { people: number; assignments: number; direct: number; peopleWithDirect: number; entitlementsOnlyDirect: number };
  entitlements: { entitlement: string; source: string; privileged: boolean; holders: number; direct: number; viaModel: number }[];
  people: { person: string; entitlement: string; source: string; privileged: boolean }[];
  more: number;
  notes: string[];
}

export async function accessOutsideModel(t: Transport, o: { query?: string; maxRows?: number; onProgress?: (m: string) => void } = {}): Promise<OutsideModel> {
  const notes: string[] = [];
  const ents = new Map<string, OutsideModel['entitlements'][number]>();
  const people: OutsideModel['people'] = [];
  const maxRows = o.maxRows ?? 50_000;
  const totals = { people: 0, assignments: 0, direct: 0, peopleWithDirect: 0, entitlementsOnlyDirect: 0 };
  let more = 0;
  o.onProgress?.('Reading everyone’s access...');
  for await (const d of pageSearch(t, ['identities'], o.query?.trim() || '*', { includeNested: true, fields: ['id', 'displayName', 'name', 'inactive', 'attributes.cloudLifecycleState', 'access'], max: 1_000_000 })) {
    if (!isActive(d)) continue;
    totals.people++;
    if (totals.people % 2000 === 0) o.onProgress?.(`Reading everyone’s access... ${totals.people.toLocaleString('en-US')} people`);
    const person = String(d['displayName'] ?? d['name'] ?? d['id']);
    let any = false;
    for (const a of arr(d['access']).map(obj)) {
      if (a['type'] !== 'ENTITLEMENT') continue;
      totals.assignments++;
      const source = refName(a['source']) ?? '?';
      const name = String(a['displayName'] ?? a['name'] ?? a['value'] ?? a['id']);
      const key = String(a['id'] ?? `${source}|${name}`);
      const e = ents.get(key) ?? { entitlement: name, source, privileged: a['privileged'] === true, holders: 0, direct: 0, viaModel: 0 };
      e.holders++;
      if (a['standalone'] === true) {
        e.direct++;
        totals.direct++;
        any = true;
        if (people.length < maxRows) people.push({ person, entitlement: name, source, privileged: e.privileged });
        else more++;
      } else e.viaModel++;
      ents.set(key, e);
    }
    if (any) totals.peopleWithDirect++;
  }
  const entitlements = [...ents.values()].filter((e) => e.direct > 0).sort((a, b) => Number(b.privileged) - Number(a.privileged) || b.direct - a.direct);
  totals.entitlementsOnlyDirect = entitlements.filter((e) => e.viaModel === 0).length;
  notes.push('“Direct” means the person holds the entitlement on its own: by request, by an admin, or picked up from the source by aggregation. It is not part of any role or access profile the person has. Active people only.');
  if (more) notes.push(`${(people.length + more).toLocaleString('en-US')} direct assignments; the first ${people.length.toLocaleString('en-US')} are in the download. Narrow with a search query.`);
  return { totals, entitlements, people, more, notes };
}

// ------------------------------------------------------------ role composition

export interface CompositionRow {
  role: string;
  roleOwner?: string;
  roleState: string;
  assignment: string;
  accessProfile?: string;
  entitlement?: string;
  source?: string;
  note?: string;
}

export async function roleComposition(t: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<{ rows: CompositionRow[]; totals: { roles: number; accessProfiles: number; emptyRoles: number; emptyProfiles: number; profilesNotInARole: number; disabledRoles: number }; notes: string[] }> {
  const notes: string[] = [];
  o.onProgress?.('Reading access profiles...');
  const aps = new Map<string, { name: string; source?: string; enabled: boolean; ents: { name: string }[] }>();
  for await (const ap of pageList(t, '/access-profiles/v1', {}, { max: 100_000 })) {
    aps.set(String(ap['id']), { name: String(ap['name'] ?? ap['id']), source: refName(ap['source']), enabled: ap['enabled'] !== false, ents: arr(ap['entitlements']).map(obj).map((e) => ({ name: String(e['name'] ?? e['id']) })) });
  }
  o.onProgress?.('Reading roles...');
  const rows: CompositionRow[] = [];
  const used = new Set<string>();
  let roles = 0;
  let emptyRoles = 0;
  let disabledRoles = 0;
  for await (const r of pageList(t, '/roles/v1', {}, { max: 100_000 })) {
    roles++;
    const enabled = r['enabled'] !== false;
    if (!enabled) disabledRoles++;
    const mtype = String(obj(r['membership'])['type'] ?? '');
    const base = { role: String(r['name'] ?? r['id']), roleOwner: refName(r['owner']), roleState: enabled ? 'enabled' : 'disabled', assignment: mtype === 'STANDARD' ? 'by criteria' : mtype === 'IDENTITY_LIST' ? 'named people' : r['requestable'] === true ? 'by request' : 'not set' };
    const refs = arr(r['accessProfiles']).map(obj);
    const direct = arr(r['entitlements']).map(obj);
    if (!refs.length && !direct.length) {
      emptyRoles++;
      rows.push({ ...base, note: 'Empty role: grants nothing' });
      continue;
    }
    for (const ref of refs) {
      const ap = aps.get(String(ref['id']));
      used.add(String(ref['id']));
      if (!ap) rows.push({ ...base, accessProfile: String(ref['name'] ?? ref['id']), note: 'Access profile no longer exists' });
      else if (!ap.ents.length) rows.push({ ...base, accessProfile: ap.name, source: ap.source, note: 'Access profile has no entitlements' });
      else for (const e of ap.ents) rows.push({ ...base, accessProfile: ap.name, entitlement: e.name, source: ap.source, note: ap.enabled ? undefined : 'Access profile is disabled' });
    }
    for (const e of direct) rows.push({ ...base, entitlement: String(e['name'] ?? e['id']), source: refName(e['source']), note: undefined });
  }
  const emptyProfiles = [...aps.values()].filter((a) => !a.ents.length).length;
  const notInRole = [...aps.keys()].filter((id) => !used.has(id)).length;
  rows.sort((a, b) => a.role.localeCompare(b.role) || String(a.accessProfile ?? '').localeCompare(String(b.accessProfile ?? '')) || String(a.entitlement ?? '').localeCompare(String(b.entitlement ?? '')));
  notes.push('One row per role, access profile and entitlement. Entitlements put straight into a role have no access profile.');
  return { rows, totals: { roles, accessProfiles: aps.size, emptyRoles, emptyProfiles, profilesNotInARole: notInRole, disabledRoles }, notes };
}

// ------------------------------------------------------------ aggregation safety

export interface AggRow {
  source: string;
  type: string;
  authoritative: boolean;
  deleteThreshold: number | null;
  runs: number;
  failed: number;
  thresholdHits: number;
  lastRun?: string;
  lastOk?: string;
  lastRemoved: number | null;
  usualRemoved: number | null;
  findings: string[];
}

const numOf = (attrs: Record<string, unknown>, re: RegExp): number | null => {
  for (const [k, v] of Object.entries(attrs)) if (re.test(k) && v !== '' && v !== null && Number.isFinite(Number(v))) return Number(v);
  return null;
};

export async function aggregationSafety(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: AggRow[]; totals: { sources: number; flagged: number; failed: number; thresholdHits: number; stale: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 14;
  const notes: string[] = [];
  const bySource = new Map<string, AggRow & { removed: number[] }>();
  o.onProgress?.('Reading sources...');
  for await (const s of pageList(t, '/sources/v1', {})) {
    const thr = s['deleteThreshold'];
    bySource.set(String(s['name'] ?? s['id']), { source: String(s['name'] ?? s['id']), type: String(s['type'] ?? s['connectorName'] ?? ''), authoritative: s['authoritative'] === true, deleteThreshold: typeof thr === 'number' ? thr : thr !== undefined && thr !== null && Number.isFinite(Number(thr)) ? Number(thr) : null, runs: 0, failed: 0, thresholdHits: 0, lastRemoved: null, usualRemoved: null, findings: [], removed: [] });
  }
  o.onProgress?.('Reading aggregation events...');
  const events: Record<string, unknown>[] = [];
  for await (const e of pageSearch(t, ['events'], `operation:AGGREGATE AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'name', 'technicalName', 'status', 'target', 'attributes'], max: 50_000 })) events.push(e);
  events.sort((a, b) => String(a['created']).localeCompare(String(b['created'])));
  let sawNumbers = false;
  for (const e of events) {
    const tech = `${e['technicalName'] ?? ''} ${e['name'] ?? ''}`;
    if (!/account/i.test(tech) || /entitlement|group/i.test(tech)) continue;
    const at = obj(e['attributes']);
    const name = str(at['sourceName']) ?? String(obj(e['target'])['name'] ?? '').replace(/\s*\[source\]$/i, '');
    const row = bySource.get(name);
    if (!row) continue;
    const created = String(e['created'] ?? '');
    const text = JSON.stringify(at);
    const failed = /fail|error/i.test(`${e['status'] ?? ''} ${tech}`);
    if (/start/i.test(tech)) continue;
    row.runs++;
    row.lastRun = created;
    if (failed) row.failed++;
    else row.lastOk = created;
    if (/threshold/i.test(text)) row.thresholdHits++;
    const removed = numOf(at, /^(removed|deleted|accountsremoved|accountsdeleted|deletes)$/i);
    if (removed !== null && !failed) {
      sawNumbers = true;
      row.removed.push(removed);
      row.lastRemoved = removed;
    }
  }
  const rows: AggRow[] = [];
  for (const { removed, ...r } of bySource.values()) {
    if (/delimited|file/i.test(r.type) && !r.runs && !r.authoritative) {
      rows.push(r);
      continue;
    }
    if (removed.length >= 3) {
      r.usualRemoved = median(removed.slice(0, -1));
      if (r.lastRemoved !== null && r.lastRemoved >= 10 && r.lastRemoved > 5 * Math.max(r.usualRemoved, 1)) r.findings.push(`Last run removed ${r.lastRemoved} accounts (usual: ${Math.round(r.usualRemoved)})`);
    }
    if (r.thresholdHits) r.findings.push(`Delete threshold reached ${r.thresholdHits} time${r.thresholdHits > 1 ? 's' : ''}: deletions were skipped, so ISC still lists accounts the source no longer has`);
    if (r.failed && r.failed === r.runs) r.findings.push(`Every aggregation failed in the last ${days} days`);
    else if (r.failed) r.findings.push(`${r.failed} of ${r.runs} aggregations failed`);
    if (!r.runs) r.findings.push(`No account aggregation in the last ${days} days`);
    if (r.deleteThreshold !== null && r.deleteThreshold >= 50) r.findings.push(`Delete threshold is ${r.deleteThreshold}%: a broken read could remove ${r.deleteThreshold >= 100 ? 'every account' : 'half the accounts or more'} in one run`);
    if (r.authoritative && r.deleteThreshold !== null && r.deleteThreshold > 10) r.findings.push(`Authoritative source with a ${r.deleteThreshold}% delete threshold: identities are removed with their accounts`);
    rows.push(r);
  }
  rows.sort((a, b) => b.findings.length - a.findings.length || a.source.localeCompare(b.source));
  if (!events.length) notes.push('No aggregation events found, or this sign-in cannot search events (needs sp:search:read).');
  else if (!sawNumbers) notes.push('The aggregation events on this tenant do not carry the number of removed accounts, so sudden drops cannot be detected; failures and threshold warnings still are.');
  notes.push('The delete threshold stops an aggregation from removing more than that share of a source’s accounts in one run. When it is reached, ISC skips the deletions and warns.');
  return { days, rows, totals: { sources: rows.length, flagged: rows.filter((r) => r.findings.length).length, failed: rows.filter((r) => r.failed).length, thresholdHits: rows.filter((r) => r.thresholdHits).length, stale: rows.filter((r) => !r.runs).length }, notes };
}

// ------------------------------------------------------------ service accounts

export interface ServiceAccountRow {
  account: string;
  source: string;
  subtype?: string;
  owner?: string;
  ownerState?: string;
  enabled: boolean;
  hasAccess: boolean | null;
  lastUsed?: string;
  findings: string[];
}

export async function serviceAccounts(t: Transport, o: { now?: Date; unusedDays?: number; onProgress?: (m: string) => void } = {}): Promise<{ from: 'machine-accounts' | 'accounts'; rows: ServiceAccountRow[]; byOwner: { owner: string; ownerState: string; accounts: number }[]; totals: { accounts: number; noOwner: number; ownerLeft: number; unused: number; enabledNoOwner: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const unusedDays = o.unusedDays ?? 90;
  const notes: string[] = [];
  const raw: (Omit<ServiceAccountRow, 'findings' | 'ownerState'> & { ownerId?: string })[] = [];
  let from: 'machine-accounts' | 'accounts' = 'machine-accounts';
  o.onProgress?.('Reading machine accounts...');
  try {
    // The machine account list needs the experimental header on every page.
    const tx = { request: (r) => t.request({ ...r, experimental: true }) } as Transport;
    for await (const a of pageList(tx, '/machine-accounts/v1', {}, { max: 200_000 })) {
      const ow = obj(a['ownerIdentity']);
      raw.push({ account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), source: refName(a['source']) ?? '?', subtype: str(obj(a['subtype'])['displayName']) ?? str(obj(a['subtype'])['technicalName']) ?? str(a['subtype']), owner: refName(ow), ownerId: str(ow['id']), enabled: a['enabled'] !== false, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null, lastUsed: str(a['lastUsedAt']) });
    }
  } catch (e) {
    const st = (e as { status?: number }).status;
    if (st !== 403 && st !== 404 && st !== 400) throw e;
    from = 'accounts';
    raw.length = 0;
    notes.push(`The machine account list is not available (${st === 403 ? 'needs idn:mis-account:read, or the tenant has no Machine Identity Security' : reason(e)}), so accounts ISC marks as machine accounts were read instead. Last-used dates are not known this way.`);
    for await (const a of pageList(t, '/accounts/v1', { filters: 'isMachine eq true' }, { max: 200_000 })) {
      const ow = obj(a['ownerIdentity']);
      raw.push({ account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), source: str(a['sourceName']) ?? refName(a['source']) ?? '?', owner: refName(ow), ownerId: str(ow['id']), enabled: a['disabled'] !== true, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null });
    }
  }
  const people = await peopleById(t, raw.map((r) => r.ownerId ?? '').filter(Boolean), o.onProgress);
  const rows: ServiceAccountRow[] = [];
  const byOwner = new Map<string, { owner: string; ownerState: string; accounts: number }>();
  for (const { ownerId, ...r } of raw) {
    const findings: string[] = [];
    const p = ownerId ? people.get(ownerId) : undefined;
    const ownerState = !ownerId && !r.owner ? undefined : p ? (p.active ? 'active' : p.lifecycle ?? 'inactive') : 'not found in ISC';
    if (!ownerId && !r.owner) findings.push('No owner');
    else if (ownerState !== 'active') findings.push(`Owner has left (${ownerState})`);
    const used = r.lastUsed ? Date.parse(r.lastUsed) : NaN;
    if (r.enabled && Number.isFinite(used) && now.getTime() - used > unusedDays * DAY) findings.push(`Not used for ${Math.floor((now.getTime() - used) / DAY)} days`);
    rows.push({ ...r, ownerState, findings });
    if (r.owner) {
      const g = byOwner.get(r.owner) ?? { owner: r.owner, ownerState: ownerState ?? '', accounts: 0 };
      g.accounts++;
      byOwner.set(r.owner, g);
    }
  }
  rows.sort((a, b) => b.findings.length - a.findings.length || Number(b.enabled) - Number(a.enabled) || a.account.localeCompare(b.account));
  if (!rows.length) notes.push('ISC lists no machine accounts. Machine account classification is set per source (Machine Accounts section of the source).');
  return {
    from,
    rows,
    byOwner: [...byOwner.values()].sort((a, b) => Number(a.ownerState === 'active') - Number(b.ownerState === 'active') || b.accounts - a.accounts),
    totals: { accounts: rows.length, noOwner: rows.filter((r) => r.findings.includes('No owner')).length, ownerLeft: rows.filter((r) => r.findings.some((f) => f.startsWith('Owner has left'))).length, unused: rows.filter((r) => r.findings.some((f) => f.startsWith('Not used'))).length, enabledNoOwner: rows.filter((r) => r.enabled && r.findings.includes('No owner')).length },
    notes,
  };
}

// ------------------------------------------------------------ multiple accounts on one source

export async function multipleAccounts(t: Transport, o: { activeOnly?: boolean; onProgress?: (m: string) => void } = {}): Promise<{ rows: { person: string; personState: string; source: string; authoritative: boolean; accounts: number; enabled: number; names: string }[]; bySource: { source: string; people: number }[]; totals: { people: number; withDuplicates: number; onAuthoritative: number }; notes: string[] }> {
  const auth = new Set<string>();
  for await (const s of pageList(t, '/sources/v1', {})) if (s['authoritative'] === true) auth.add(String(s['name']));
  const rows = [];
  const bySource = new Map<string, number>();
  let people = 0;
  const dup = new Set<string>();
  o.onProgress?.('Reading everyone’s accounts...');
  for await (const d of pageSearch(t, ['identities'], '*', { includeNested: true, fields: ['id', 'displayName', 'name', 'inactive', 'attributes.cloudLifecycleState', 'accounts'], max: 1_000_000 })) {
    const active = isActive(d);
    if (o.activeOnly !== false && !active) continue;
    people++;
    if (people % 2000 === 0) o.onProgress?.(`Reading everyone’s accounts... ${people.toLocaleString('en-US')} people`);
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const a of arr(d['accounts']).map(obj)) {
      const src = refName(a['source']) ?? '?';
      if (/^(identitynow|identity security cloud)$/i.test(src)) continue;
      groups.set(src, [...(groups.get(src) ?? []), a]);
    }
    for (const [source, list] of groups) {
      if (list.length < 2) continue;
      dup.add(String(d['id']));
      bySource.set(source, (bySource.get(source) ?? 0) + 1);
      rows.push({ person: String(d['displayName'] ?? d['name'] ?? d['id']), personState: String(obj(d['attributes'])['cloudLifecycleState'] ?? (active ? 'active' : 'inactive')), source, authoritative: auth.has(source), accounts: list.length, enabled: list.filter((a) => a['disabled'] !== true).length, names: list.map((a) => String(a['name'] ?? a['accountId'] ?? a['id'])).join(', ') });
    }
  }
  rows.sort((a, b) => Number(b.authoritative) - Number(a.authoritative) || b.accounts - a.accounts || a.person.localeCompare(b.person));
  return {
    rows,
    bySource: [...bySource.entries()].map(([source, n]) => ({ source, people: n })).sort((a, b) => b.people - a.people),
    totals: { people, withDuplicates: dup.size, onAuthoritative: rows.filter((r) => r.authoritative).length },
    notes: ['Two accounts on the authoritative source usually mean a rehire or a duplicate record in HR, and ISC picks one of them for the identity. On other sources it is often an admin or test account correlated to the person; check that it is meant to be.'],
  };
}

// ------------------------------------------------------------ password failures

export async function passwordFailures(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: { when: string; person: string; source: string; event: string; by: string; error: string }[]; bySource: { source: string; passed: number; failed: number }[]; totals: { events: number; passed: number; failed: number; people: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 14;
  const rows = [];
  const bySource = new Map<string, { source: string; passed: number; failed: number }>();
  let events = 0;
  let passed = 0;
  const who = new Set<string>();
  o.onProgress?.('Reading password events...');
  for await (const e of pageSearch(t, ['events'], `type:PASSWORD_ACTIVITY AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'name', 'technicalName', 'status', 'target', 'actor', 'attributes'], max: 100_000 })) {
    events++;
    const at = obj(e['attributes']);
    const source = str(at['sourceName']) ?? str(at['source']) ?? str(at['appName']) ?? 'ISC';
    const g = bySource.get(source) ?? { source, passed: 0, failed: 0 };
    const failed = /fail|error/i.test(`${e['status'] ?? ''} ${e['name'] ?? ''}`);
    if (failed) {
      g.failed++;
      const person = String(obj(e['target'])['name'] ?? at['accountName'] ?? '?');
      who.add(person);
      rows.push({ when: String(e['created'] ?? ''), person, source, event: String(e['name'] ?? e['technicalName'] ?? ''), by: String(obj(e['actor'])['name'] ?? ''), error: String(at['errors'] ?? at['error'] ?? at['info'] ?? at['message'] ?? '').slice(0, 300) });
    } else if (/pass|success|complet/i.test(`${e['status'] ?? ''} ${e['name'] ?? ''}`)) {
      g.passed++;
      passed++;
    }
    bySource.set(source, g);
  }
  rows.sort((a, b) => b.when.localeCompare(a.when));
  const notes = ['From ISC audit events of type password activity: changes, resets and syncs to other sources. A person whose sync failed on one source has different passwords until they change it again.'];
  if (!events) notes.unshift(`No password events in the last ${days} days: ISC password management is not used, or this sign-in cannot search events.`);
  return { days, rows, bySource: [...bySource.values()].sort((a, b) => b.failed - a.failed || a.source.localeCompare(b.source)), totals: { events, passed, failed: rows.length, people: who.size }, notes };
}

// ------------------------------------------------------------ reassigned reviews

export async function reassignedReviews(t: Transport, o: { now?: Date; days?: number; maxCampaigns?: number; onProgress?: (m: string) => void } = {}): Promise<{ campaigns: number; rows: { campaign: string; certification: string; from: string; to: string; toState: string; comment: string; decisions: string; signed: string }[]; byReceiver: { reviewer: string; received: number }[]; totals: { certifications: number; reassigned: number; toSomeoneWhoLeft: number; withoutComment: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 180;
  const notes: string[] = [];
  const camps: Record<string, unknown>[] = [];
  for await (const c of pageList(t, '/campaigns/v1', {})) {
    const when = Date.parse(String(c['created'] ?? ''));
    if (!Number.isFinite(when) || when >= now.getTime() - days * DAY) camps.push(c);
  }
  camps.sort((a, b) => String(b['created'] ?? '').localeCompare(String(a['created'] ?? '')));
  const max = o.maxCampaigns ?? 40;
  if (camps.length > max) notes.push(`${camps.length} campaigns in the period: the newest ${max} were checked.`);
  const raw: { campaign: string; certification: string; from: string; to: string; toId?: string; comment: string; decisions: string; signed: string }[] = [];
  let certs = 0;
  for (const c of camps.slice(0, max)) {
    o.onProgress?.(`Reading reviews in ${c['name'] ?? c['id']}...`);
    for await (const cert of pageList(t, '/certifications/v1', { filters: `campaign.id eq ${JSON.stringify(String(c['id']))}` })) {
      certs++;
      const re = obj(cert['reassignment']);
      const from = refName(obj(re['from'])['reviewer']) ?? refName(re['from']);
      if (!from) continue;
      const rv = obj(cert['reviewer']);
      raw.push({ campaign: String(c['name'] ?? c['id']), certification: String(cert['name'] ?? cert['id']), from, to: refName(rv) ?? '?', toId: str(rv['id']), comment: str(re['comment']) ?? '', decisions: `${cert['decisionsMade'] ?? 0} of ${cert['decisionsTotal'] ?? 0}`, signed: str(cert['signed'])?.slice(0, 10) ?? '' });
    }
  }
  const people = await peopleById(t, raw.map((r) => r.toId ?? '').filter(Boolean), o.onProgress);
  const rows = raw.map(({ toId, ...r }) => {
    const p = toId ? people.get(toId) : undefined;
    return { ...r, toState: p ? (p.active ? 'active' : p.lifecycle ?? 'inactive') : '' };
  });
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.to, (by.get(r.to) ?? 0) + 1);
  rows.sort((a, b) => Number(a.toState === 'active' || a.toState === '') - Number(b.toState === 'active' || b.toState === '') || a.campaign.localeCompare(b.campaign));
  notes.push('A reassigned review is decided by someone other than the reviewer the campaign chose. Auditors ask who passed it on, to whom and why; one person receiving many reviews is a sign of rubber-stamping.');
  return { campaigns: Math.min(camps.length, max), rows, byReceiver: [...by.entries()].map(([reviewer, received]) => ({ reviewer, received })).sort((a, b) => b.received - a.received), totals: { certifications: certs, reassigned: rows.length, toSomeoneWhoLeft: rows.filter((r) => r.toState && r.toState !== 'active').length, withoutComment: rows.filter((r) => !r.comment).length }, notes };
}
