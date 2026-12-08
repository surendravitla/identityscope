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
import { peopleById } from './operations-watch.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import { plainReason } from './plain.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
const reason = plainReason;
const isActive = (d: Record<string, unknown>) => d['inactive'] !== true && !LEFT.test(String(obj(d['attributes'])['cloudLifecycleState'] ?? ''));

// ------------------------------------------------------------ access outside the model

export interface OutsideModel {
  totals: { people: number; assignments: number; direct: number; peopleWithDirect: number; entitlementsOnlyDirect: number };
  entitlements: { entitlement: string; source: string; privileged: boolean; holders: number; direct: number; viaModel: number }[];
  people: { person: string; entitlement: string; source: string; privileged: boolean }[];
  more: number;
  notes: string[];
}

export async function accessOutsideModel(t: Transport, o: { query?: string; sourceIds?: string[]; maxRows?: number; onProgress?: (m: string) => void } = {}): Promise<OutsideModel> {
  const notes: string[] = [];
  const ents = new Map<string, OutsideModel['entitlements'][number]>();
  const people: OutsideModel['people'] = [];
  const maxRows = o.maxRows ?? 50_000;
  const totals = { people: 0, assignments: 0, direct: 0, peopleWithDirect: 0, entitlementsOnlyDirect: 0 };
  let more = 0;
  // Chosen sources narrow both what is read (identities with access on them) and what is counted.
  const onlySources = new Set(o.sourceIds ?? []);
  const bySource = onlySources.size ? `@access(source.id:(${[...onlySources].map((x) => JSON.stringify(x)).join(' OR ')}))` : '';
  const query = [o.query?.trim() ? `(${o.query.trim()})` : '', bySource].filter(Boolean).join(' AND ') || '*';
  o.onProgress?.('Reading everyone’s access...');
  for await (const d of pageSearch(t, ['identities'], query, { includeNested: true, fields: ['id', 'displayName', 'name', 'inactive', 'attributes.cloudLifecycleState', 'access'], max: 1_000_000 })) {
    if (!isActive(d)) continue;
    totals.people++;
    if (totals.people % 2000 === 0) o.onProgress?.(`Reading everyone’s access... ${totals.people.toLocaleString('en-US')} identities`);
    const person = String(d['displayName'] ?? d['name'] ?? d['id']);
    let any = false;
    for (const a of arr(d['access']).map(obj)) {
      if (a['type'] !== 'ENTITLEMENT') continue;
      const sourceId = str(obj(a['source'])['id']);
      if (onlySources.size && sourceId && !onlySources.has(sourceId)) continue;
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
  notes.push('“Direct” means the identity holds the entitlement on its own: by request, by an admin, or picked up from the source by aggregation. It is not part of any role or access profile the identity has. Active identities only.');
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

export async function roleComposition(t: Transport, o: { roleIds?: string[]; onProgress?: (m: string) => void } = {}): Promise<{ rows: CompositionRow[]; totals: { roles: number; accessProfiles: number; emptyRoles: number; emptyProfiles: number; profilesNotInARole: number; disabledRoles: number }; notes: string[] }> {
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
  const onlyRoles = new Set(o.roleIds ?? []);
  for await (const r of pageList(t, '/roles/v1', {}, { max: 100_000 })) {
    if (onlyRoles.size && !onlyRoles.has(String(r['id']))) {
      // Not chosen: still remember which access profiles it uses, for "not in any role".
      for (const ref of arr(r['accessProfiles']).map(obj)) used.add(String(ref['id']));
      continue;
    }
    roles++;
    const enabled = r['enabled'] !== false;
    if (!enabled) disabledRoles++;
    const mtype = String(obj(r['membership'])['type'] ?? '');
    const base = { role: String(r['name'] ?? r['id']), roleOwner: refName(r['owner']), roleState: enabled ? 'enabled' : 'disabled', assignment: mtype === 'STANDARD' ? 'by criteria' : mtype === 'IDENTITY_LIST' ? 'named identities' : r['requestable'] === true ? 'by request' : 'not set' };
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
  lastRun?: string;
  lastOk?: string;
  findings: string[];
}

/**
 * Only uses what ISC documents: the source's delete threshold and the
 * passed/failed account aggregation events. (How many accounts a run removed
 * and whether the threshold was reached are not in a documented field, so
 * they are not guessed.)
 */
export async function aggregationSafety(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: AggRow[]; totals: { sources: number; flagged: number; failed: number; stale: number; highThreshold: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 14;
  const notes: string[] = [];
  const bySource = new Map<string, AggRow>();
  o.onProgress?.('Reading sources...');
  for await (const s of pageList(t, '/sources/v1', {})) {
    const thr = s['deleteThreshold'];
    bySource.set(String(s['name'] ?? s['id']), { source: String(s['name'] ?? s['id']), type: String(s['type'] ?? s['connectorName'] ?? ''), authoritative: s['authoritative'] === true, deleteThreshold: thr !== undefined && thr !== null && thr !== '' && Number.isFinite(Number(thr)) ? Number(thr) : null, runs: 0, failed: 0, findings: [] });
  }
  o.onProgress?.('Reading aggregation events...');
  const events: Record<string, unknown>[] = [];
  for await (const e of pageSearch(t, ['events'], `operation:AGGREGATE AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'name', 'technicalName', 'status', 'target', 'attributes'], max: 50_000 })) events.push(e);
  events.sort((a, b) => String(a['created']).localeCompare(String(b['created'])));
  for (const e of events) {
    const tech = `${e['technicalName'] ?? ''} ${e['name'] ?? ''}`;
    if (!/account/i.test(tech) || /entitlement|group/i.test(tech) || /start/i.test(tech)) continue;
    const name = str(obj(e['attributes'])['sourceName']) ?? String(obj(e['target'])['name'] ?? '');
    const row = bySource.get(name);
    if (!row) continue;
    const created = String(e['created'] ?? '');
    row.runs++;
    row.lastRun = created;
    if (/fail|error/i.test(`${e['status'] ?? ''} ${tech}`)) row.failed++;
    else row.lastOk = created;
  }
  const rows = [...bySource.values()];
  for (const r of rows) {
    if (r.failed && r.failed === r.runs) r.findings.push(`Every aggregation failed in the last ${days} days`);
    else if (r.failed) r.findings.push(`${r.failed} of ${r.runs} aggregations failed`);
    if (!r.runs && events.length) r.findings.push(`No account aggregation in the last ${days} days`);
    if (r.deleteThreshold !== null && r.deleteThreshold >= 50) r.findings.push(`Delete threshold is ${r.deleteThreshold}%: a broken read could remove ${r.deleteThreshold >= 100 ? 'every account' : 'half the accounts or more'} in one run`);
    else if (r.authoritative && r.deleteThreshold !== null && r.deleteThreshold > 10) r.findings.push(`Authoritative source with a ${r.deleteThreshold}% delete threshold: identities are removed with their accounts`);
  }
  rows.sort((a, b) => b.findings.length - a.findings.length || a.source.localeCompare(b.source));
  if (!events.length) notes.push('No aggregation events found, or this sign-in cannot search events (needs sp:search:read). Only the delete thresholds are shown.');
  notes.push('The delete threshold stops an aggregation from removing more than that share of a source’s accounts in one run. Sources fed by file upload aggregate only when a file is loaded.');
  return { days, rows, totals: { sources: rows.length, flagged: rows.filter((r) => r.findings.length).length, failed: rows.filter((r) => r.failed).length, stale: rows.filter((r) => !r.runs).length, highThreshold: rows.filter((r) => (r.deleteThreshold ?? 0) >= 50).length }, notes };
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

export async function serviceAccounts(t: Transport, o: { now?: Date; unusedDays?: number; sourceIds?: string[]; readAll?: boolean; onProgress?: (m: string) => void } = {}): Promise<{ from: 'machine-accounts' | 'accounts'; rows: ServiceAccountRow[]; byOwner: { owner: string; ownerState: string; accounts: number }[]; totals: { accounts: number; noOwner: number; ownerLeft: number; unused: number; enabledNoOwner: number }; notes: string[] }> {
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
    // No machine account list (it comes with Machine Identity Security). The machine flag on accounts is
    // the other place ISC keeps this, and reading it means reading accounts: only of the sources asked for,
    // or of every source when the caller says so.
    const sources = (o.sourceIds ?? []).filter((x) => /^[A-Za-z0-9-]+$/.test(x));
    if (!sources.length && !o.readAll) {
      notes.push(`This tenant has no machine account list in ISC${st === 403 ? ' that these credentials can read (it needs idn:mis-account:read and Machine Identity Security)' : ' (it comes with Machine Identity Security)'}. Choose sources on "All in one list" to look for service accounts on them.`);
    } else {
      notes.push(`This tenant has no machine account list in ISC, so the accounts of ${sources.length ? 'the chosen sources' : 'every source'} were read and the ones ISC flags as machine accounts are listed. Last-used dates are not known this way.`);
      let seen = 0;
      for (const filters of sources.length ? sources.map((x) => `sourceId eq ${JSON.stringify(x)}`) : [undefined]) {
        for await (const a of pageList(t, '/accounts/v1', filters ? { filters } : {}, { max: 1_000_000 })) {
          if (++seen % 5000 === 0) o.onProgress?.(`Reading accounts... ${seen.toLocaleString('en-US')}`);
          if (a['isMachine'] !== true) continue;
          const ow = obj(a['ownerIdentity']);
          raw.push({ account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), source: str(a['sourceName']) ?? refName(a['source']) ?? '?', owner: refName(ow), ownerId: str(ow['id']), enabled: a['disabled'] !== true, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null });
        }
      }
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
  if (!rows.length && from === 'machine-accounts') notes.push('ISC lists no machine accounts. Machine account classification is set per source (Machine Accounts section of the source).');
  return {
    from,
    rows,
    byOwner: [...byOwner.values()].sort((a, b) => Number(a.ownerState === 'active') - Number(b.ownerState === 'active') || b.accounts - a.accounts),
    totals: { accounts: rows.length, noOwner: rows.filter((r) => r.findings.includes('No owner')).length, ownerLeft: rows.filter((r) => r.findings.some((f) => f.startsWith('Owner has left'))).length, unused: rows.filter((r) => r.findings.some((f) => f.startsWith('Not used'))).length, enabledNoOwner: rows.filter((r) => r.enabled && r.findings.includes('No owner')).length },
    notes,
  };
}

// ------------------------------------------------------------ multiple accounts on one source

export async function multipleAccounts(t: Transport, o: { activeOnly?: boolean; sourceIds?: string[]; onProgress?: (m: string) => void } = {}): Promise<{ rows: { person: string; personState: string; source: string; authoritative: boolean; accounts: number; enabled: number; names: string }[]; bySource: { source: string; people: number }[]; totals: { people: number; withDuplicates: number; onAuthoritative: number }; notes: string[] }> {
  const auth = new Set<string>();
  for await (const s of pageList(t, '/sources/v1', {})) if (s['authoritative'] === true) auth.add(String(s['name']));
  const rows = [];
  const bySource = new Map<string, number>();
  let people = 0;
  const dup = new Set<string>();
  o.onProgress?.('Reading everyone’s accounts...');
  const onlySources = new Set(o.sourceIds ?? []);
  const query = onlySources.size ? `@accounts(source.id:(${[...onlySources].map((x) => JSON.stringify(x)).join(' OR ')}))` : '*';
  for await (const d of pageSearch(t, ['identities'], query, { includeNested: true, fields: ['id', 'displayName', 'name', 'inactive', 'attributes.cloudLifecycleState', 'accounts'], max: 1_000_000 })) {
    const active = isActive(d);
    if (o.activeOnly !== false && !active) continue;
    people++;
    if (people % 2000 === 0) o.onProgress?.(`Reading everyone’s accounts... ${people.toLocaleString('en-US')} identities`);
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const a of arr(d['accounts']).map(obj)) {
      const src = refName(a['source']) ?? '?';
      if (/^(identitynow|identity security cloud)$/i.test(src)) continue;
      const sourceId = str(obj(a['source'])['id']);
      if (onlySources.size && sourceId && !onlySources.has(sourceId)) continue;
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
    notes: ['Two accounts on the authoritative source usually mean a rehire or a duplicate record in HR, and ISC picks one of them for the identity. On other sources it is often an admin or test account correlated to the identity; check that it is meant to be.'],
  };
}

// ------------------------------------------------------------ password failures

export async function passwordFailures(t: Transport, o: { now?: Date; days?: number; sourceNames?: string[]; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: { when: string; person: string; source: string; event: string; by: string; error: string }[]; bySource: { source: string; passed: number; failed: number }[]; totals: { events: number; passed: number; failed: number; people: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 14;
  const rows = [];
  const bySource = new Map<string, { source: string; passed: number; failed: number }>();
  let events = 0;
  let passed = 0;
  const who = new Set<string>();
  o.onProgress?.('Reading password events...');
  for await (const e of pageSearch(t, ['events'], `type:PASSWORD_ACTIVITY AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'name', 'technicalName', 'status', 'target', 'actor', 'attributes'], max: 100_000 })) {
    const at = obj(e['attributes']);
    const source = str(at['sourceName']) ?? str(at['source']) ?? str(at['appName']) ?? 'ISC';
    if (o.sourceNames?.length && !o.sourceNames.includes(source)) continue;
    events++;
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
  const notes = ['From ISC audit events of type password activity: changes, resets and syncs to other sources. An identity whose sync failed on one source has different passwords until they change it again.'];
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
  notes.push('A reassigned review is decided by someone other than the reviewer the campaign chose. Auditors ask who passed it on, to whom and why; one identity receiving many reviews is a sign of rubber-stamping.');
  return { campaigns: Math.min(camps.length, max), rows, byReceiver: [...by.entries()].map(([reviewer, received]) => ({ reviewer, received })).sort((a, b) => b.received - a.received), totals: { certifications: certs, reassigned: rows.length, toSomeoneWhoLeft: rows.filter((r) => r.toState && r.toState !== 'active').length, withoutComment: rows.filter((r) => !r.comment).length }, notes };
}

// ------------------------------------------------------------ lifecycle state settings

export interface LifecycleRow {
  profile: string;
  state: string;
  kind: 'active' | 'leaver';
  enabled: boolean;
  people: number | null;
  accounts: string;
  removesAccess: boolean;
  grants: number;
  findings: string[];
}

/** What each lifecycle state does (from its settings), and leaver states that leave accounts on. */
export async function lifecycleSettings(t: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<{ rows: LifecycleRow[]; totals: { profiles: number; states: number; leaverStates: number; flagged: number }; notes: string[] }> {
  const notes: string[] = [];
  const sources = new Map<string, { name: string; authoritative: boolean }>();
  for await (const s of pageList(t, '/sources/v1', {})) sources.set(String(s['id']), { name: String(s['name'] ?? s['id']), authoritative: s['authoritative'] === true });
  const targets = [...sources.entries()].filter(([, s]) => !s.authoritative);
  const rows: LifecycleRow[] = [];
  let profiles = 0;
  for await (const p of pageList(t, '/identity-profiles/v1', {})) {
    profiles++;
    const profile = String(p['name'] ?? p['id']);
    o.onProgress?.(`Reading lifecycle states of ${profile}...`);
    let states: Record<string, unknown>[] = [];
    try {
      const res = await t.request({ method: 'GET', path: `/identity-profiles/v1/${encodeURIComponent(String(p['id']))}/lifecycle-states`, query: { limit: 250 } });
      states = arr(res.data).map(obj);
    } catch (e) {
      notes.push(`Lifecycle states of ${profile} could not be read (${reason(e)}).`);
      continue;
    }
    for (const s of states) {
      const name = String(s['name'] ?? s['technicalName'] ?? s['id']);
      const leaver = /^INACTIVE/i.test(String(s['identityState'] ?? '')) || LEFT.test(`${s['technicalName'] ?? ''} ${name}`) || /offboard|separat|retire/i.test(name);
      const enabled = s['enabled'] !== false;
      const count = typeof s['identityCount'] === 'number' ? (s['identityCount'] as number) : null;
      const off = new Set<string>();
      const on = new Set<string>();
      let allOff = false;
      for (const a of arr(s['accountActions']).map(obj)) {
        const act = String(a['action'] ?? '').toUpperCase();
        const ids = a['allSources'] === true ? targets.map(([id]) => id).filter((id) => !arr(a['excludeSourceIds']).map(String).includes(id)) : arr(a['sourceIds']).map(String);
        if (act === 'DISABLE' || act === 'DELETE') {
          if (a['allSources'] === true && !arr(a['excludeSourceIds']).length) allOff = true;
          ids.forEach((id) => off.add(id));
        } else if (act === 'ENABLE') ids.forEach((id) => on.add(id));
      }
      const removesAccess = obj(s['accessActionConfiguration'])['removeAllAccessEnabled'] === true;
      const nameOf = (id: string) => sources.get(id)?.name ?? id;
      const parts = [off.size ? `turns off ${allOff ? 'every source' : [...off].map(nameOf).slice(0, 6).join(', ') + (off.size > 6 ? ` and ${off.size - 6} more` : '')}` : '', on.size ? `turns on ${[...on].map(nameOf).slice(0, 6).join(', ')}${on.size > 6 ? ` and ${on.size - 6} more` : ''}` : ''].filter(Boolean);
      const findings: string[] = [];
      if (leaver && enabled) {
        if (!off.size && !removesAccess) findings.push('Identities in this state keep every account and all access: nothing is turned off');
        else if (!off.size) findings.push('Access is removed but no account is turned off');
        else if (!allOff) {
          const left = targets.filter(([id]) => !off.has(id)).map(([, x]) => x.name);
          if (left.length) findings.push(`Accounts stay on for: ${left.slice(0, 8).join(', ')}${left.length > 8 ? ` and ${left.length - 8} more` : ''}`);
        }
      }
      if (!enabled && (count ?? 0) > 0) findings.push(`The state is switched off but ${count} identities are in it: its actions do not run`);
      rows.push({ profile, state: name, kind: leaver ? 'leaver' : 'active', enabled, people: count, accounts: parts.join('; ') || 'no account action', removesAccess, grants: arr(s['accessProfileIds']).length, findings });
    }
  }
  rows.sort((a, b) => b.findings.length - a.findings.length || a.profile.localeCompare(b.profile) || a.state.localeCompare(b.state));
  notes.push('From the lifecycle state settings of each identity profile. A state counts as a leaver state when ISC marks its identities inactive or its name says so (terminated, inactive, leaver, offboarded). Accounts a workflow or rule turns off are not seen here; check Missed leavers for what really happened.');
  return { rows, totals: { profiles, states: rows.length, leaverStates: rows.filter((r) => r.kind === 'leaver').length, flagged: rows.filter((r) => r.findings.length).length }, notes };
}

// ------------------------------------------------------------ governance groups

export async function governanceGroups(t: Transport, o: { maxGroups?: number; nameContains?: string; onProgress?: (m: string) => void } = {}): Promise<{ rows: { group: string; owner: string; ownerState: string; members: number; activeMembers: number; left: string[]; usedIn: number | null; findings: string[] }[]; totals: { groups: number; empty: number; nobodyActive: number; ownerLeft: number; unused: number }; notes: string[] }> {
  const notes: string[] = [];
  const groups: Record<string, unknown>[] = [];
  o.onProgress?.('Reading governance groups...');
  const part = o.nameContains?.trim().toLowerCase();
  for await (const g of pageList(t, '/workgroups/v1', {})) if (!part || String(g['name'] ?? '').toLowerCase().includes(part)) groups.push(g);
  const max = o.maxGroups ?? 500;
  if (groups.length > max) notes.push(`${groups.length} groups; members were read for the first ${max}.`);
  const members = new Map<string, { id: string; name: string }[]>();
  for (const [i, g] of groups.slice(0, max).entries()) {
    if (i % 20 === 0) o.onProgress?.(`Reading members (${i + 1} of ${Math.min(groups.length, max)} groups)...`);
    const list: { id: string; name: string }[] = [];
    if (g['memberCount'] !== 0) {
      try {
        for await (const m of pageList(t, `/workgroups/v1/${encodeURIComponent(String(g['id']))}/members`, {})) list.push({ id: String(m['id']), name: String(m['name'] ?? m['id']) });
      } catch (e) {
        notes.push(`Members of ${g['name']} could not be read (${reason(e)}).`);
        continue;
      }
    }
    members.set(String(g['id']), list);
  }
  const people = await peopleById(t, [...[...members.values()].flat().map((m) => m.id), ...groups.map((g) => String(obj(g['owner'])['id'] ?? '')).filter(Boolean)], o.onProgress);
  const rows = groups.map((g) => {
    const ms = members.get(String(g['id']));
    const left = (ms ?? []).filter((m) => !people.get(m.id)?.active).map((m) => people.get(m.id)?.name ?? m.name);
    const ow = obj(g['owner']);
    const op = ow['id'] ? people.get(String(ow['id'])) : undefined;
    const ownerState = !ow['id'] ? 'none' : op ? (op.active ? 'active' : op.lifecycle ?? 'inactive') : 'not found in ISC';
    const usedIn = typeof g['connectionCount'] === 'number' ? (g['connectionCount'] as number) : null;
    const findings: string[] = [];
    if (ms) {
      if (!ms.length) findings.push('No members: anything sent to this group reaches nobody');
      else if (left.length === ms.length) findings.push('Every member has left');
      else if (left.length) findings.push(`${left.length} member${left.length > 1 ? 's have' : ' has'} left`);
    }
    if (ownerState !== 'active') findings.push(ownerState === 'none' ? 'No owner' : `Owner has left (${ownerState})`);
    if (usedIn === 0) findings.push('Not used anywhere');
    return { group: String(g['name'] ?? g['id']), owner: refName(ow) ?? '', ownerState, members: ms?.length ?? Number(g['memberCount'] ?? 0), activeMembers: ms ? ms.length - left.length : 0, left, usedIn, findings };
  });
  rows.sort((a, b) => b.findings.length - a.findings.length || a.group.localeCompare(b.group));
  notes.push('“Used in” is the number of places ISC says the group is connected to (approvals, source ownership and so on).');
  return { rows, totals: { groups: rows.length, empty: rows.filter((r) => r.findings.some((f) => f.startsWith('No members'))).length, nobodyActive: rows.filter((r) => r.findings.includes('Every member has left')).length, ownerLeft: rows.filter((r) => r.findings.some((f) => f.startsWith('Owner has left'))).length, unused: rows.filter((r) => r.usedIn === 0).length }, notes };
}
