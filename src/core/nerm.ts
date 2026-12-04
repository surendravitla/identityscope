/**
 * Non-Employee Risk Management (NERM), read-only.
 *
 * NERM has its own API (https://{tenant}.nonemployee.com/api) but accepts the
 * same Identity Security token, so no second secret is needed. The token needs
 * a NERM scope; nerm:api:read-only is enough for everything here.
 *
 * Every NERM call goes through assertNermReadOnly: GET only, on a fixed list
 * of read endpoints. NERM's own audit query is a POST, so it is not used.
 */
import { pageList, pageSearch, type Request, type Transport } from './transport.js';
import { plainReason } from './plain.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission (the API token needs a NERM scope such as nerm:api:read-only)' : plainReason(e));

const NERM_READ: RegExp[] = [
  /^\/profiles$/,
  /^\/profile_types$/,
  /^\/profile_types\/[A-Za-z0-9-]+\/ne_attributes$/,
  /^\/users$/,
  /^\/workflow_sessions$/,
  /^\/risk_scores$/,
  /^\/risk_levels$/,
];
export const NERM_ENDPOINTS = NERM_READ.length;

/** Refuses anything that is not a GET on a listed NERM read endpoint. */
export function assertNermReadOnly(req: Request): void {
  if (req.method === 'GET' && NERM_READ.some((r) => r.test(req.path)) && req.body === undefined) return;
  throw new Error(`IdentityScope is read-only: refused ${req.method} ${req.path} on NERM.`);
}

/** "acme" or a copied NERM address -> https://acme.nonemployee.com/api */
export function nermBaseUrl(input: string): string {
  const v = input.trim();
  if (/^[a-z0-9-]+$/i.test(v)) return `https://${v}.nonemployee.com/api`;
  const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  if (u.protocol !== 'https:' && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) throw new Error('The NERM address must use https.');
  if (u.hostname.endsWith('.nonemployee.com')) return `https://${u.hostname}/api`;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '') || '/api'}`;
}

/** Reads one NERM list: { <key>: [...], _metadata } with limit/offset paging. */
export async function* nermList(t: Transport, path: string, key: string, query: Record<string, string> = {}, max = 200_000): AsyncGenerator<Record<string, unknown>> {
  const limit = 100;
  let offset = 0;
  let seen = 0;
  let previous = '';
  for (;;) {
    const res = await t.request({ method: 'GET', path, query: { ...query, limit, offset, metadata: true } });
    const body = obj(res.data);
    const page = arr(body[key]).map(obj);
    const first = String(page[0]?.['id'] ?? '');
    if (offset > 0 && first && first === previous) return; // the server ignored the offset
    previous = first;
    for (const p of page) {
      yield p;
      if (++seen >= max) return;
    }
    const total = Number(obj(body['_metadata'])['total']);
    offset += page.length;
    if (page.length < limit || (Number.isFinite(total) && offset >= total)) return;
  }
}

// ------------------------------------------------------------ shared reading

interface NermAttr {
  uid: string;
  label: string;
  type: string;
  profileTypeId?: string;
  dateFormat?: string;
}

interface NermData {
  types: Map<string, { name: string; category?: string; iscSynced: boolean }>;
  attrs: NermAttr[];
  profiles: Record<string, unknown>[];
  notes: string[];
}

async function readNerm(t: Transport, o: { onProgress?: (m: string) => void; profiles?: boolean }): Promise<NermData> {
  const notes: string[] = [];
  const types = new Map<string, { name: string; category?: string; iscSynced: boolean }>();
  o.onProgress?.('Reading NERM profile types...');
  for await (const p of nermList(t, '/profile_types', 'profile_types')) {
    if (p['archived'] === true) continue;
    types.set(String(p['id']), { name: String(p['name'] ?? p['id']), category: str(p['category']), iscSynced: p['isc_synced'] === true });
  }
  const attrs: NermAttr[] = [];
  for (const [id, pt] of types) {
    o.onProgress?.(`Reading attributes of ${pt.name}...`);
    try {
      for await (const a of nermList(t, `/profile_types/${id}/ne_attributes`, 'ne_attributes')) {
        if (a['archived'] === true) continue;
        attrs.push({ uid: String(a['uid'] ?? ''), label: String(a['label'] ?? a['uid'] ?? ''), type: String(a['type'] ?? a['data_type'] ?? ''), profileTypeId: id, dateFormat: str(a['date_format']) });
      }
    } catch (e) {
      notes.push(`Attributes of ${pt.name} could not be read (${reason(e)}).`);
    }
  }
  const profiles: Record<string, unknown>[] = [];
  if (o.profiles !== false) {
    o.onProgress?.('Reading NERM profiles...');
    for await (const p of nermList(t, '/profiles', 'profiles')) {
      profiles.push(p);
      if (profiles.length % 2000 === 0) o.onProgress?.(`Reading NERM profiles... ${profiles.length.toLocaleString('en-US')}`);
    }
  }
  return { types, attrs, profiles, notes };
}

/** NERM dates follow the attribute's format (mm/dd/yyyy by default); ISO also works. */
export function parseNermDate(v: unknown, format = 'mm/dd/yyyy'): Date | null {
  const s = str(v);
  if (!s) return null;
  const iso = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(s);
  if (iso) return new Date(Date.UTC(+iso[1]!, +iso[2]! - 1, +iso[3]!));
  const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (!m) return null;
  const dayFirst = /^dd/.test(format);
  const [mm, dd] = dayFirst ? [+m[2]!, +m[1]!] : [+m[1]!, +m[2]!];
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return new Date(Date.UTC(+m[3]!, mm - 1, dd));
}

/** "Jane Roe (jane@x.com)" -> { name, email } (owner and contributor attributes look like this). */
export function parseNermUser(v: unknown): { name: string; email?: string }[] {
  const s = str(v);
  if (!s) return [];
  if (!/\(/.test(s)) return [{ name: s }];
  return [...s.matchAll(/([^,(]+?)\s*\(([^)]+@[^)]+)\)/g)].map((m) => ({ name: m[1]!.trim(), email: m[2]!.trim().toLowerCase() }));
}

const ACTIVE = (s: unknown) => String(s ?? '').toLowerCase() === 'active';

// ------------------------------------------------------------ overview: end dates and sponsors

export interface NermProfileRow {
  id: string;
  name: string;
  type: string;
  status: string;
  endDate?: string;
  daysLeft?: number;
  sponsors: string;
  sponsorProblem?: string;
}

export interface NermOverview {
  totals: { profiles: number; active: number; pastEnd: number; ending: number; noSponsor: number; sponsorLeft: number };
  byType: { type: string; category?: string; active: number; inactive: number; onLeave: number; terminated: number }[];
  endAttribute?: string;
  sponsorAttributes: string[];
  pastEnd: NermProfileRow[];
  ending: NermProfileRow[];
  sponsorIssues: NermProfileRow[];
  notes: string[];
}

/** Finds people in ISC by email: status for sponsors and owners. */
async function iscPeopleByEmail(t: Transport, emails: string[], onProgress?: (m: string) => void): Promise<Map<string, { name: string; active: boolean; lifecycle?: string }>> {
  const out = new Map<string, { name: string; active: boolean; lifecycle?: string }>();
  const list = [...new Set(emails.filter(Boolean))];
  for (let i = 0; i < list.length; i += 50) {
    onProgress?.(`Checking sponsors in ISC (${Math.min(i + 50, list.length)} of ${list.length})...`);
    const batch = list.slice(i, i + 50);
    for await (const d of pageSearch(t, ['identities'], `email:(${batch.map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'displayName', 'name', 'email', 'inactive', 'attributes.cloudLifecycleState'], max: 500 })) {
      const email = String(d['email'] ?? '').toLowerCase();
      const lc = str(obj(d['attributes'])['cloudLifecycleState']);
      const active = d['inactive'] !== true && !/inactive|terminat|disabled|leaver|deleted/i.test(lc ?? '');
      const prev = out.get(email);
      if (!prev || (active && !prev.active)) out.set(email, { name: String(d['displayName'] ?? d['name'] ?? email), active, lifecycle: lc });
    }
  }
  return out;
}

export async function nermOverview(
  nerm: Transport,
  isc: Transport,
  o: { now?: Date; days?: number; endAttribute?: string; onProgress?: (m: string) => void } = {},
): Promise<NermOverview> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const d = await readNerm(nerm, { onProgress: o.onProgress });
  const notes = [...d.notes];
  const want = o.endAttribute?.trim().toLowerCase();
  const dateAttrs = d.attrs.filter((a) => /date/i.test(a.type));
  const endAttrs = want ? dateAttrs.filter((a) => a.uid.toLowerCase() === want || a.label.toLowerCase() === want) : dateAttrs.filter((a) => /end|expir|termination|until|last.?day/i.test(`${a.uid} ${a.label}`));
  const sponsorAttrs = d.attrs.filter((a) => /owner/i.test(a.type) || (/contributor/i.test(a.type) && /sponsor|manager|owner/i.test(`${a.uid} ${a.label}`)));
  if (!endAttrs.length) notes.push(want ? `No date attribute named “${o.endAttribute}” on any profile type.` : 'No end-date attribute found (a date attribute with end, expiry or termination in its name). Name the attribute to use.');
  if (!sponsorAttrs.length) notes.push('No owner (sponsor) attribute found on the profile types, so sponsors are not checked.');
  const byType = new Map<string, NermOverview['byType'][number]>();
  const pastEnd: NermProfileRow[] = [];
  const ending: NermProfileRow[] = [];
  const sponsorRows: { row: NermProfileRow; people: { name: string; email?: string }[] }[] = [];
  let active = 0;
  for (const p of d.profiles) {
    const typeId = String(p['profile_type_id'] ?? '');
    const pt = d.types.get(typeId);
    const type = pt?.name ?? typeId;
    const status = String(p['status'] ?? '');
    const bt = byType.get(type) ?? { type, category: pt?.category, active: 0, inactive: 0, onLeave: 0, terminated: 0 };
    const sl = status.toLowerCase();
    if (sl === 'active') bt.active++;
    else if (sl === 'on leave') bt.onLeave++;
    else if (sl === 'terminated') bt.terminated++;
    else bt.inactive++;
    byType.set(type, bt);
    if (!ACTIVE(status)) continue;
    active++;
    const attrs = obj(p['attributes']);
    const mine = (list: NermAttr[]) => list.filter((a) => !a.profileTypeId || a.profileTypeId === typeId);
    let end: Date | null = null;
    for (const a of mine(endAttrs)) {
      end = parseNermDate(attrs[a.uid], a.dateFormat);
      if (end) break;
    }
    const people = mine(sponsorAttrs).flatMap((a) => parseNermUser(attrs[a.uid]));
    const row: NermProfileRow = { id: String(p['id']), name: String(p['name'] ?? p['id']), type, status, sponsors: people.map((x) => (x.email ? `${x.name} (${x.email})` : x.name)).join(', ') };
    if (end) {
      row.endDate = end.toISOString().slice(0, 10);
      row.daysLeft = Math.floor((end.getTime() - now.getTime()) / DAY);
      if (row.daysLeft < 0) pastEnd.push(row);
      else if (row.daysLeft <= days) ending.push(row);
    }
    if (mine(sponsorAttrs).length) sponsorRows.push({ row, people });
  }
  const found0 = await iscPeopleByEmail(isc, sponsorRows.flatMap((s) => s.people.map((x) => x.email ?? '')), o.onProgress).catch((e) => {
    notes.push(`Sponsors could not be checked in ISC (${reason(e)}).`);
    return null;
  });
  const sponsorIssues: NermProfileRow[] = [];
  for (const { row, people } of sponsorRows) {
    if (!people.length) row.sponsorProblem = 'No sponsor';
    else if (found0) {
      const found = people.map((x) => (x.email ? found0.get(x.email) : undefined));
      if (found.every((f) => f && !f.active)) row.sponsorProblem = `Sponsor has left (${found.map((f) => f!.lifecycle ?? 'inactive').join(', ')})`;
      else if (found.every((f) => !f)) row.sponsorProblem = 'Sponsor not found in ISC';
    }
    if (row.sponsorProblem) sponsorIssues.push(row);
  }
  pastEnd.sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
  ending.sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
  sponsorIssues.sort((a, b) => String(a.sponsorProblem).localeCompare(String(b.sponsorProblem)) || a.name.localeCompare(b.name));
  return {
    totals: { profiles: d.profiles.length, active, pastEnd: pastEnd.length, ending: ending.length, noSponsor: sponsorIssues.filter((r) => r.sponsorProblem === 'No sponsor').length, sponsorLeft: sponsorIssues.filter((r) => /left/.test(r.sponsorProblem ?? '')).length },
    byType: [...byType.values()].sort((a, b) => a.type.localeCompare(b.type)),
    endAttribute: endAttrs.map((a) => a.label).filter((x, i, all) => all.indexOf(x) === i).join(', ') || undefined,
    sponsorAttributes: [...new Set(sponsorAttrs.map((a) => a.label))],
    pastEnd,
    ending,
    sponsorIssues,
    notes,
  };
}

// ------------------------------------------------------------ NERM vs ISC

export interface NermSyncRow {
  profile: string;
  type: string;
  nermStatus: string;
  iscPerson?: string;
  iscState?: string;
  problem: string;
}

export interface NermSync {
  sources: string[];
  rows: NermSyncRow[];
  totals: { synced: number; checked: number; leftInNermActiveInIsc: number; activeInNermLeftInIsc: number; notInIsc: number };
  notes: string[];
}

/**
 * Compares NERM profile status with the identity in ISC. The link is the
 * account on ISC's NERM source(s), whose native identity is the profile ID.
 */
export async function nermSync(nerm: Transport, isc: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<NermSync> {
  const d = await readNerm(nerm, { onProgress: o.onProgress });
  const notes = [...d.notes];
  const srcs: { id: string; name: string }[] = [];
  for await (const s of pageList(isc, '/sources/v1', {})) {
    const kind = `${s['type'] ?? ''} ${s['connectorName'] ?? ''} ${s['connector'] ?? ''}`;
    if (/non-?employee|nerm/i.test(kind)) srcs.push({ id: String(s['id']), name: String(s['name'] ?? s['id']) });
  }
  if (!srcs.length) notes.push('No Non-Employee Risk Management source found in ISC, so profiles cannot be matched to identities.');
  const byProfile = new Map<string, string>();
  for (const s of srcs) {
    o.onProgress?.(`Reading accounts on ${s.name}...`);
    for await (const a of pageList(isc, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(s.id)}` }, { max: 500_000 })) {
      const pid = str(a['nativeIdentity']) ?? str(a['uuid']);
      const iid = str(a['identityId']) ?? str(obj(a['identity'])['id']);
      if (pid && iid) byProfile.set(pid, iid);
    }
  }
  const ids = [...new Set(byProfile.values())];
  const people = new Map<string, { name: string; active: boolean; state?: string }>();
  for (let i = 0; i < ids.length; i += 100) {
    o.onProgress?.(`Reading identities in ISC (${Math.min(i + 100, ids.length)} of ${ids.length})...`);
    for await (const p of pageSearch(isc, ['identities'], `id:(${ids.slice(i, i + 100).map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'displayName', 'name', 'inactive', 'attributes.cloudLifecycleState'], max: 200 })) {
      const lc = str(obj(p['attributes'])['cloudLifecycleState']);
      people.set(String(p['id']), { name: String(p['displayName'] ?? p['name'] ?? p['id']), active: p['inactive'] !== true && !/inactive|terminat|disabled|leaver|deleted/i.test(lc ?? ''), state: lc ?? (p['inactive'] === true ? 'inactive' : undefined) });
    }
  }
  const rows: NermSyncRow[] = [];
  const totals = { synced: 0, checked: 0, leftInNermActiveInIsc: 0, activeInNermLeftInIsc: 0, notInIsc: 0 };
  for (const p of d.profiles) {
    const pt = d.types.get(String(p['profile_type_id'] ?? ''));
    if (!pt?.iscSynced) continue;
    totals.synced++;
    const status = String(p['status'] ?? '');
    const base = { profile: String(p['name'] ?? p['id']), type: pt.name, nermStatus: status };
    const iid = byProfile.get(String(p['id'])) ?? (str(p['uid']) ? byProfile.get(String(p['uid'])) : undefined);
    const person = iid ? people.get(iid) : undefined;
    if (!person) {
      if (ACTIVE(status) && srcs.length) {
        totals.notInIsc++;
        rows.push({ ...base, problem: 'Active in NERM but no identity in ISC' });
      }
      continue;
    }
    totals.checked++;
    if (!ACTIVE(status) && status.toLowerCase() !== 'on leave' && person.active) {
      totals.leftInNermActiveInIsc++;
      rows.push({ ...base, iscPerson: person.name, iscState: person.state ?? 'active', problem: `${status} in NERM but active in ISC` });
    } else if (ACTIVE(status) && !person.active) {
      totals.activeInNermLeftInIsc++;
      rows.push({ ...base, iscPerson: person.name, iscState: person.state, problem: 'Active in NERM but inactive in ISC' });
    }
  }
  rows.sort((a, b) => a.problem.localeCompare(b.problem) || a.profile.localeCompare(b.profile));
  if (!totals.synced) notes.push('No profile type is marked as synced to ISC, so nothing was compared.');
  return { sources: srcs.map((s) => s.name), rows, totals, notes };
}

// ------------------------------------------------------------ workflow sessions waiting

export interface NermSessions {
  totals: { sessions: number; waiting: number };
  byStatus: { status: string; sessions: number }[];
  waiting: { workflow: string; status: string; profile?: string; age?: number; id: string }[];
  notes: string[];
}

const WAITING = /^(pending|waiting|requested|new|assigned|invitation_sent|attempting)/i;

export async function nermSessions(nerm: Transport, o: { now?: Date; minDays?: number; onProgress?: (m: string) => void } = {}): Promise<NermSessions> {
  const now = o.now ?? new Date();
  const notes: string[] = [];
  const counts = new Map<string, number>();
  const waiting: NermSessions['waiting'] = [];
  let total = 0;
  o.onProgress?.('Reading NERM workflow sessions...');
  for await (const s of nermList(nerm, '/workflow_sessions', 'workflow_sessions', {}, 100_000)) {
    total++;
    const status = String(s['status'] ?? 'unknown');
    counts.set(status, (counts.get(status) ?? 0) + 1);
    if (!WAITING.test(status)) continue;
    const at = Date.parse(String(s['created_at'] ?? s['updated_at'] ?? ''));
    const age = Number.isFinite(at) ? Math.floor((now.getTime() - at) / DAY) : undefined;
    if (age !== undefined && age < (o.minDays ?? 0)) continue;
    const wf = String(s['workflow_name'] ?? obj(s['workflow'])['name'] ?? s['workflow_id'] ?? '?');
    waiting.push({ workflow: wf, status, profile: str(s['profile_name']) ?? str(s['profile_id']), age, id: String(s['id'] ?? '') });
  }
  if (waiting.some((w) => w.age === undefined)) notes.push('NERM did not return when these sessions started, so their age is unknown.');
  waiting.sort((a, b) => (b.age ?? -1) - (a.age ?? -1) || a.workflow.localeCompare(b.workflow));
  return { totals: { sessions: total, waiting: waiting.length }, byStatus: [...counts.entries()].map(([status, sessions]) => ({ status, sessions })).sort((a, b) => b.sessions - a.sessions), waiting, notes };
}

// ------------------------------------------------------------ risk and portal users

export interface NermRisk {
  rows: { profile: string; type: string; status: string; level: string; score: number | null }[];
  totals: { scored: number; high: number; highActive: number };
  notes: string[];
}

export async function nermRisk(nerm: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<NermRisk> {
  const notes: string[] = [];
  o.onProgress?.('Reading NERM risk levels and scores...');
  const levels = new Map<string, { label: string; points: number; order: number }>();
  for await (const l of nermList(nerm, '/risk_levels', 'risk_levels')) levels.set(String(l['id']), { label: String(l['label'] ?? ''), points: Number(l['points'] ?? 0), order: Number(l['order'] ?? 0) });
  const top = [...levels.values()].sort((a, b) => b.points - a.points || b.order - a.order)[0];
  const isHigh = (id: unknown) => {
    const l = levels.get(String(id ?? ''));
    return !!l && (/high|critical|severe/i.test(l.label) || (top !== undefined && l === top));
  };
  const scores = new Map<string, { level: string; score: number | null; high: boolean }>();
  let scored = 0;
  for await (const r of nermList(nerm, '/risk_scores', 'risk_scores')) {
    if (String(r['object_type'] ?? '') !== 'Profile') continue;
    scored++;
    const lid = r['overall_risk_level_id'];
    scores.set(String(r['object_id']), { level: levels.get(String(lid ?? ''))?.label ?? '?', score: typeof r['overall_score'] === 'number' ? (r['overall_score'] as number) : Number(r['overall_score']) || null, high: isHigh(lid) });
  }
  const d = await readNerm(nerm, { onProgress: o.onProgress });
  notes.push(...d.notes);
  const rows: NermRisk['rows'] = [];
  for (const p of d.profiles) {
    const s = scores.get(String(p['id']));
    if (!s?.high) continue;
    rows.push({ profile: String(p['name'] ?? p['id']), type: d.types.get(String(p['profile_type_id'] ?? ''))?.name ?? '?', status: String(p['status'] ?? ''), level: s.level, score: s.score });
  }
  rows.sort((a, b) => Number(ACTIVE(b.status)) - Number(ACTIVE(a.status)) || (b.score ?? 0) - (a.score ?? 0));
  if (!levels.size) notes.push('No risk levels are set up in NERM.');
  return { rows, totals: { scored, high: rows.length, highActive: rows.filter((r) => ACTIVE(r.status)).length }, notes };
}

export interface NermUsers {
  rows: { user: string; email?: string; type: string; nermStatus: string; lastLogin?: string; iscState: string }[];
  totals: { users: number; active: number; leftInIsc: number; neverLoggedIn: number };
  notes: string[];
}

/** NERM portal users (sponsors, managers, admins) whose ISC identity has left but who are still active in NERM. */
export async function nermUsers(nerm: Transport, isc: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<NermUsers> {
  const notes: string[] = [];
  o.onProgress?.('Reading NERM users...');
  const users: Record<string, unknown>[] = [];
  for await (const u of nermList(nerm, '/users', 'users')) users.push(u);
  const active = users.filter((u) => ACTIVE(u['status']));
  const ids = [...new Set(active.map((u) => str(u['sailpoint_identity_id'])).filter((x): x is string => !!x))];
  const people = new Map<string, { active: boolean; state?: string }>();
  for (let i = 0; i < ids.length; i += 100) {
    o.onProgress?.(`Checking NERM users in ISC (${Math.min(i + 100, ids.length)} of ${ids.length})...`);
    for await (const p of pageSearch(isc, ['identities'], `id:(${ids.slice(i, i + 100).map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'inactive', 'attributes.cloudLifecycleState'], max: 200 })) {
      const lc = str(obj(p['attributes'])['cloudLifecycleState']);
      people.set(String(p['id']), { active: p['inactive'] !== true && !/inactive|terminat|disabled|leaver|deleted/i.test(lc ?? ''), state: lc ?? (p['inactive'] === true ? 'inactive' : undefined) });
    }
  }
  const rows: NermUsers['rows'] = [];
  for (const u of active) {
    const id = str(u['sailpoint_identity_id']);
    const p = id ? people.get(id) : undefined;
    const iscState = !id ? '' : !p ? 'not found in ISC' : p.active ? '' : p.state ?? 'inactive';
    if (!iscState) continue;
    rows.push({ user: String(u['name'] ?? u['login'] ?? u['id']), email: str(u['email']), type: String(u['type'] ?? ''), nermStatus: String(u['status'] ?? ''), lastLogin: str(u['last_login']), iscState });
  }
  const noLink = active.filter((u) => !str(u['sailpoint_identity_id'])).length;
  if (noLink) notes.push(`${noLink} active NERM user${noLink > 1 ? 's are' : ' is'} not linked to an ISC identity, so their status in ISC is unknown.`);
  return { rows, totals: { users: users.length, active: active.length, leftInIsc: rows.length, neverLoggedIn: active.filter((u) => !str(u['last_login'])).length }, notes };
}
