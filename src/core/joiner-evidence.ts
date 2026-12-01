/**
 * Joiner evidence: for each person, what ISC says a joiner should have done,
 * whether the joiner criteria are met, and what ISC recorded. ISC has no single
 * "joiner triggered" event, so this puts the three pieces side by side:
 *
 * 1. Expected: the lifecycle state's configuration (access profiles it grants,
 *    sources it enables), read from the identity profile.
 * 2. Criteria: the identity profile's cloudLifecycleState mapping worked out
 *    for the person with the transform engine, compared with the state ISC
 *    holds.
 * 3. Recorded: lifecycle-change events, account activities and account
 *    creates (passed or failed) for the person.
 *
 * Read-only.
 */
import { pageSearch, type Transport } from './transport.js';
import type { Person } from './lifecycle-gaps.js';
import { LEAVER_STATE, PREHIRE } from './lifecycle-gaps.js';
import { accountsOf, identityInput, readMappings, readTransforms } from './lab/transform-people.js';
import { TransformEngine } from './lab/transforms.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const q = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;

export interface StateConfig {
  profileId: string;
  profile: string;
  state: string;
  name: string;
  enabled: boolean;
  accessProfiles: { id: string; name: string; sourceId?: string; source?: string }[];
  enableSources: { id: string; name: string }[];
}

export type Verdict =
  | 'Criteria met, state not applied'
  | 'State does not match the criteria'
  | 'Joiner ran, provisioning failed'
  | 'Joiner ran, still in progress'
  | 'Joiner ran, access not in place'
  | 'No joiner activity recorded'
  | 'Joiner complete'
  | 'Could not tell';

export interface Evidence {
  when?: string;
  what: string;
  status?: string;
  detail?: string;
}

export interface JoinerCheck {
  person: string;
  id: string;
  email?: string;
  profile: string;
  created?: string;
  lifecycle?: string;
  /** cloudLifecycleState the profile's mapping gives for the person now; undefined when it cannot be worked out here. */
  criteria?: string;
  criteriaNote?: string;
  expected: string[];
  missing: string[];
  verdict: Verdict;
  why: string;
  evidence: Evidence[];
  /** Why the person was checked. */
  reason: string;
}

export interface JoinerEvidence {
  states: StateConfig[];
  rows: JoinerCheck[];
  totals: Record<Verdict, number> & { checked: number };
  notes: string[];
}

/** What each lifecycle state of the identity profiles does. */
export async function readStateConfigs(t: Transport, profiles: Map<string, string>, notes: string[], sourceNames: Map<string, string> = new Map()): Promise<StateConfig[]> {
  const out: StateConfig[] = [];
  const apIds = new Set<string>();
  const raw: { profileId: string; profile: string; s: Record<string, unknown> }[] = [];
  let refused = 0;
  for (const [profileId, profile] of profiles) {
    if (!/^[A-Za-z0-9-]+$/.test(profileId)) continue;
    try {
      const r = await t.request({ method: 'GET', path: `/identity-profiles/v1/${profileId}/lifecycle-states` });
      for (const s of Array.isArray(r.data) ? (r.data as Record<string, unknown>[]) : []) {
        raw.push({ profileId, profile, s });
        for (const id of (s['accessProfileIds'] as unknown[]) ?? []) apIds.add(String(id));
      }
    } catch (e) {
      const st = (e as { status?: number }).status;
      if (st !== 403 && st !== 404) throw e;
      refused++;
    }
  }
  if (refused) notes.push(`The lifecycle states of ${refused} identity profile${refused === 1 ? '' : 's'} could not be read (needs the idn:identity-profile:read scope), so their joiners are judged by the accounts most of their people have.`);
  const aps = new Map<string, { name: string; sourceId?: string; source?: string }>();
  if (apIds.size) {
    for await (const d of pageSearch(t, ['accessprofiles'], '*', { includeNested: false, fields: ['id', 'name', 'source'] })) {
      const id = String(d['id']);
      if (apIds.has(id)) aps.set(id, { name: str(d['name']) ?? id, sourceId: str(obj(d['source'])['id']), source: str(obj(d['source'])['name']) });
    }
  }
  for (const { profileId, profile, s } of raw) {
    const enable = ((s['accountActions'] as Record<string, unknown>[] | undefined) ?? []).filter((a) => String(a['action']).toUpperCase() === 'ENABLE').flatMap((a) => ((a['sourceIds'] as unknown[]) ?? []).map(String));
    out.push({
      profileId,
      profile,
      state: String(s['technicalName'] ?? s['name'] ?? ''),
      name: String(s['name'] ?? s['technicalName'] ?? ''),
      enabled: s['enabled'] !== false,
      accessProfiles: ((s['accessProfileIds'] as unknown[]) ?? []).map(String).map((id) => ({ id, ...(aps.get(id) ?? { name: id }) })),
      enableSources: enable.map((id) => ({ id, name: sourceNames.get(id) ?? id })),
    });
  }
  return out;
}

/** What the person is missing of what their lifecycle state should give them. */
export function missingFor(p: Person, cfg: StateConfig | undefined): { expected: string[]; missing: string[] } {
  if (!cfg) return { expected: [], missing: [] };
  const expected: string[] = [];
  const missing: string[] = [];
  const held = new Set(p.access.filter((a) => a.type === 'ACCESS_PROFILE').map((a) => a.id));
  for (const ap of cfg.accessProfiles) {
    expected.push(`access profile ${ap.name}`);
    if (!held.has(ap.id)) missing.push(`access profile ${ap.name}`);
    if (ap.sourceId && !p.accounts.some((a) => a.sourceId === ap.sourceId)) {
      const label = `account on ${ap.source ?? ap.sourceId}`;
      if (!missing.includes(label)) missing.push(label);
    }
  }
  for (const s of cfg.enableSources) {
    const acct = p.accounts.find((a) => a.sourceId === s.id);
    const label = acct?.source ?? s.name;
    expected.push(`enabled account on ${label}`);
    if (!acct) {
      if (!missing.includes(`account on ${label}`)) missing.push(`account on ${label}`);
    }
    else if (acct.disabled) missing.push(`enabled account on ${label} (it is disabled)`);
  }
  return { expected, missing };
}

const LIFECYCLE_EVENT = /lifecycle|cloud automated/i;
const CREATE = /create/i;

/** Events and account activities that bear on the joiner, newest first. */
export async function recorded(t: Transport, p: Person, since: string): Promise<Evidence[]> {
  const out: Evidence[] = [];
  for await (const a of pageSearch(t, ['accountactivities'], `recipient.id:${q(p.id)} AND created:>=${since}`, { max: 500 })) {
    if (obj(a['recipient'])['id'] !== p.id) continue;
    const action = String(a['action'] ?? '');
    const reqs = (Array.isArray(a['accountRequests']) ? a['accountRequests'] : []) as Record<string, unknown>[];
    const creates = reqs.filter((r) => CREATE.test(String(r['op'] ?? '')));
    if (!LIFECYCLE_EVENT.test(action) && !CREATE.test(action) && !creates.length) continue;
    const errors = [...(Array.isArray(a['errors']) ? (a['errors'] as unknown[]) : []), ...creates.flatMap((r) => (Array.isArray(obj(r['result'])['errors']) ? (obj(r['result'])['errors'] as unknown[]) : []))].map(String);
    const targets = creates.map((r) => str(obj(r['provisioningTarget'])['name']) ?? str(obj(r['source'])['name'])).filter(Boolean);
    out.push({
      when: str(a['created']),
      what: `${action || 'Account activity'}${targets.length ? `: create account on ${[...new Set(targets)].join(', ')}` : str(a['sources']) ? ` (${a['sources']})` : ''}`,
      status: str(a['status']),
      detail: [...new Set(errors)].join('; ') || undefined,
    });
  }
  if (p.username) {
    for await (const e of pageSearch(t, ['events'], `target.name:${q(p.username)} AND created:>=${since}`, { max: 500 })) {
      if (obj(e['target'])['name'] !== p.username) continue;
      const name = String(e['name'] ?? e['technicalName'] ?? '');
      if (!LIFECYCLE_EVENT.test(name) && !/create account/i.test(name)) continue;
      const at = obj(e['attributes']);
      const change = str(at['cloudLifecycleStateBefore']) || str(at['cloudLifecycleStateAfter']) ? ` (${at['cloudLifecycleStateBefore'] ?? 'none'} → ${at['cloudLifecycleStateAfter'] ?? at['cloudLifecycleStateAfterActual'] ?? '?'})` : '';
      out.push({ when: str(e['created']), what: `${name}${change}${str(at['sourceName']) ? ` on ${at['sourceName']}` : ''}`, status: str(e['status']), detail: str(at['errors']) ?? str(at['error']) });
    }
  }
  return out.sort((a, b) => String(b.when ?? '').localeCompare(String(a.when ?? '')));
}

/** The verdict from the three pieces. Pure: for tests. */
export function judge(c: { lifecycle?: string; criteria?: string; missing: string[]; expected: string[]; evidence: Evidence[] }): { verdict: Verdict; why: string } {
  const failed = c.evidence.filter((e) => /fail|error/i.test(e.status ?? '') || /failed/i.test(e.what));
  const pending = c.evidence.filter((e) => /pending|progress|queued|submitted/i.test(e.status ?? ''));
  const ran = c.evidence.length > 0;
  if (c.criteria && c.lifecycle?.toLowerCase() !== c.criteria.toLowerCase() && !LEAVER_STATE.test(c.criteria)) {
    if (PREHIRE.test(c.criteria)) return { verdict: 'State does not match the criteria', why: `The identity profile's lifecycle mapping gives "${c.criteria}" for this identity today, but ISC shows "${c.lifecycle ?? 'no state'}": the identity may have been made active early (by hand or by an earlier value), or the source data changed back.` };
    return { verdict: 'Criteria met, state not applied', why: `The identity profile's lifecycle mapping gives "${c.criteria}" for this identity today, but ISC shows "${c.lifecycle ?? 'no state'}". The joiner has not happened: usually the identity has not been refreshed since the data changed, or the refresh failed. (Worked out with today's account data.)` };
  }
  if (!c.missing.length) {
    if (!c.expected.length) return { verdict: 'Could not tell', why: 'The lifecycle state grants no access profiles and enables no sources, so there is nothing to check it against.' };
    return { verdict: 'Joiner complete', why: `Everything the "${c.lifecycle}" state gives is in place: ${c.expected.join(', ')}.` };
  }
  const missing = c.missing.join(', ');
  if (failed.length) {
    const f = failed[0]!;
    return { verdict: 'Joiner ran, provisioning failed', why: `Missing ${missing}. ISC tried: ${f.what}${f.when ? ` on ${f.when.slice(0, 10)}` : ''}${f.detail ? `, and it failed: ${f.detail}` : ', and it failed'}.` };
  }
  if (pending.length) return { verdict: 'Joiner ran, still in progress', why: `Missing ${missing}. ISC started: ${pending[0]!.what}, still ${pending[0]!.status?.toLowerCase()}.` };
  if (ran) return { verdict: 'Joiner ran, access not in place', why: `Missing ${missing}. ISC recorded lifecycle or account activity (latest: ${c.evidence[0]!.what}) but nothing that created it.` };
  return { verdict: 'No joiner activity recorded', why: `Missing ${missing}, and ISC recorded no lifecycle change, account activity or account create for this identity since they were created. If the state was set when the identity was created, ISC may not record a change event; the missing access is what counts.` };
}

export async function joinerEvidence(
  t: Transport,
  people: Person[],
  o: { now?: Date; graceDays?: number; recentDays?: number; max?: number; also?: { id: string; reason: string }[]; onProgress?: (m: string) => void },
): Promise<JoinerEvidence> {
  const now = o.now ?? new Date();
  const grace = o.graceDays ?? 3;
  const recentDays = o.recentDays ?? 30;
  const max = Math.min(Math.max(o.max ?? 200, 1), 1000);
  const notes: string[] = [];
  const profiles = new Map<string, string>();
  for (const p of people) if (p.profileId) profiles.set(p.profileId, p.profile);
  o.onProgress?.('Reading what each lifecycle state should grant...');
  const sourceNames = new Map<string, string>();
  for (const p of people) for (const a of p.accounts) if (a.sourceId) sourceNames.set(a.sourceId, a.source);
  const states = await readStateConfigs(t, profiles, notes, sourceNames);
  const stateOf = (p: Person) => states.find((s) => s.profileId === p.profileId && s.state.toLowerCase() === (p.lifecycle ?? '').toLowerCase());

  // Who to check: people missing what their state grants, the people already flagged, and recent joiners.
  const picked = new Map<string, string>();
  const past = (p: Person) => !p.created || now.getTime() - Date.parse(p.created) >= grace * DAY;
  for (const p of people) {
    if (p.left || PREHIRE.test(p.lifecycle ?? '') || !past(p)) continue;
    if (missingFor(p, stateOf(p)).missing.length) picked.set(p.id, 'Missing what the lifecycle state grants');
  }
  for (const a of o.also ?? []) if (!picked.has(a.id)) picked.set(a.id, a.reason);
  for (const p of people) {
    if (picked.has(p.id) || p.left || !p.created) continue;
    if (now.getTime() - Date.parse(p.created) <= recentDays * DAY && past(p)) picked.set(p.id, `Joined in the last ${recentDays} days`);
  }
  let ids = [...picked.keys()];
  if (ids.length > max) {
    notes.push(`${ids.length} identities qualified; the evidence was read for the first ${max}. Narrow the period to see the rest.`);
    ids = ids.slice(0, max);
  }
  const byId = new Map(people.map((p) => [p.id, p]));
  const chosen = ids.map((id) => byId.get(id)!).filter(Boolean);

  // Criteria: the profile's cloudLifecycleState mapping for each chosen person.
  o.onProgress?.('Working out the joiner criteria...');
  const mappings = (await readMappings(t)).filter((m) => m.attribute === 'cloudLifecycleState');
  const engine = TransformEngine.fromList(await readTransforms(t), now);
  const accounts = chosen.length && mappings.length ? await accountsOf(t, chosen.map((p) => p.id), o.onProgress) : new Map();
  if (!mappings.length) notes.push('No identity profile maps cloudLifecycleState with a transform IdentityScope can read, so the criteria could not be checked.');

  // The people list is read without identity attributes to save memory on large tenants; the
  // lifecycle mapping needs them, so they are read here for the people being checked only.
  const fullAttrs = new Map<string, Record<string, unknown>>();
  const chosenIds = chosen.map((p) => p.id).filter((id) => /^[A-Za-z0-9-]+$/.test(id));
  for (let i = 0; i < chosenIds.length; i += 100) {
    try {
      for await (const d of pageSearch(t, ['identities'], `id:(${chosenIds.slice(i, i + 100).map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'attributes'], max: 200 })) fullAttrs.set(String(d['id']), obj(d['attributes']));
    } catch {
      break; // fall back to what the people list has
    }
  }
  const rows: JoinerCheck[] = [];
  for (const [i, p] of chosen.entries()) {
    o.onProgress?.(`Reading what ISC recorded... ${i + 1} of ${chosen.length}`);
    const m = mappings.find((x) => x.profileId === p.profileId);
    let criteria: string | undefined;
    let criteriaNote: string | undefined;
    if (m) {
      const r = engine.run(m.transformDefinition, identityInput({ name: p.username, email: p.email, displayName: p.name, attributes: fullAttrs.get(p.id) ?? p.attributes }, accounts.get(p.id) ?? []));
      if (r.status === 'ok' && typeof r.value === 'string' && r.value) criteria = r.value;
      else criteriaNote = r.status === 'isc-only' ? 'The lifecycle mapping uses a rule, which only ISC can run.' : r.error ? `The lifecycle mapping could not be worked out: ${r.error}` : 'The lifecycle mapping gives no value for this identity.';
    }
    const cfg = stateOf(p);
    const { expected, missing } = missingFor(p, cfg);
    const from = new Date(Math.max(Date.parse(p.created ?? '') || 0, now.getTime() - 395 * DAY) - DAY).toISOString().slice(0, 10);
    const evidence = await recorded(t, p, from);
    const j = judge({ lifecycle: p.lifecycle, criteria, missing, expected, evidence });
    rows.push({ person: p.name, id: p.id, email: p.email, profile: p.profile, created: p.created, lifecycle: p.lifecycle, criteria, criteriaNote, expected, missing, ...j, evidence: evidence.slice(0, 20), reason: picked.get(p.id)! });
  }
  const order: Verdict[] = ['Criteria met, state not applied', 'State does not match the criteria', 'Joiner ran, provisioning failed', 'No joiner activity recorded', 'Joiner ran, access not in place', 'Joiner ran, still in progress', 'Could not tell', 'Joiner complete'];
  rows.sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || a.person.localeCompare(b.person));
  const totals = Object.fromEntries(order.map((v) => [v, rows.filter((r) => r.verdict === v).length])) as JoinerEvidence['totals'];
  totals.checked = rows.length;
  notes.push('ISC keeps audit events for a year plus the current month; older joiners have no recorded evidence.');
  return { states, rows, totals, notes };
}
