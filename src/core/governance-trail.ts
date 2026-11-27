/**
 * Features asked for again and again on the SailPoint developer community
 * that ISC has no screen or report for (0.22.0):
 *
 * - requestTrail: every access request with each approval step, who decided,
 *   the decision, the comment and when, and how provisioning ended.
 * - approverChain: who approves (and who approves revokes) for every
 *   access profile, role and requestable entitlement.
 * - accountExpiry: accounts whose expiry attribute (AD accountExpires or any
 *   date attribute) falls in the next days, or that expired but are enabled.
 * - revokesNotDone: certification revoke decisions where the person still
 *   holds the item.
 * - personTimeline: one chronological list per person.
 *
 * Everything here only reads (GET, or POST /search/v1).
 */
import { parseLoginDate } from './insights.js';
import type { PersonDetail } from './lookup.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['name']) ?? str(obj(v)['displayName']);
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : String((e as Error).message ?? e).split('\n')[0]);
const isoSecond = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Error messages come as strings, {text} or {message} objects, possibly nested in lists. */
export function messagesOf(v: unknown): string[] {
  // errorMessages is a list of lists of {locale, text} in the API specification.
  return arr(v)
    .flatMap((m) => (Array.isArray(m) ? m : [m]))
    .map((m) => (typeof m === 'string' ? m : str(obj(m)['message']) ?? str(obj(m)['text'])))
    .filter((m): m is string => !!m);
}

// ------------------------------------------------------------ request trail

export interface TrailStep {
  step: number;
  approver?: string;
  originalApprover?: string;
  scheme?: string;
  decision: string;
  decided?: string;
  comment?: string;
}

export interface TrailRequest {
  id: string;
  submitted: string;
  requestedFor?: string;
  requestedBy?: string;
  access: string;
  accessType?: string;
  requestType?: string;
  requesterComment?: string;
  state: string;
  outcome: 'completed' | 'rejected' | 'cancelled' | 'failed' | 'open';
  steps: TrailStep[];
  errors: string[];
  lastChange?: string;
}

export interface RequestTrail {
  days: number;
  item?: string;
  person?: string;
  totals: { requests: number; completed: number; rejected: number; cancelled: number; failed: number; open: number; withoutApproval: number; decisionsWithComment: number; decisions: number };
  requests: TrailRequest[];
  notes: string[];
}

function outcomeOf(state: string): TrailRequest['outcome'] {
  if (state === 'REQUEST_COMPLETED') return 'completed';
  if (state === 'REJECTED') return 'rejected';
  if (state === 'CANCELLED') return 'cancelled';
  if (/ERROR|FAILED|NOT_ALL_ITEMS_PROVISIONED|TERMINATED/.test(state)) return 'failed';
  return 'open';
}

/** One access request status record as an audit trail entry. */
export function trailOf(r: Record<string, unknown>): TrailRequest {
  const state = String(r['state'] ?? '').toUpperCase();
  const steps = arr(r['approvalDetails']).map(obj).map((a, i): TrailStep => {
    const approver = refName(a['reviewedBy']) ?? refName(a['currentOwner']) ?? refName(a['originalOwner']);
    const original = refName(a['originalOwner']);
    return {
      step: i + 1,
      approver,
      originalApprover: original && original !== approver ? original : undefined,
      scheme: str(a['scheme']),
      decision: String(a['status'] ?? 'UNKNOWN').toUpperCase(),
      decided: str(a['modified']),
      comment: str(a['comment']) ?? str(obj(a['comment'])['comment']),
    };
  });
  return {
    id: String(r['accessRequestId'] ?? r['id'] ?? ''),
    submitted: String(r['created'] ?? ''),
    requestedFor: refName(r['requestedFor']),
    requestedBy: refName(r['requester']),
    access: String(r['name'] ?? '?'),
    accessType: str(r['type']),
    requestType: str(r['requestType']),
    requesterComment: str(obj(r['requesterComment'])['comment']) ?? str(r['requesterComment']),
    state,
    outcome: outcomeOf(state),
    steps,
    errors: [...messagesOf(r['errorMessages']), ...messagesOf(obj(r['cancelledRequestDetails'])['comment'] ? [obj(r['cancelledRequestDetails'])['comment']] : [])],
    lastChange: str(r['modified']),
  };
}

export async function requestTrail(
  t: Transport,
  o: { now?: Date; days?: number; item?: string; person?: string; max?: number; onProgress?: (m: string) => void } = {},
): Promise<RequestTrail> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const since = now.getTime() - days * DAY;
  const item = o.item?.trim().toLowerCase() || undefined;
  const person = o.person?.trim().toLowerCase() || undefined;
  const notes: string[] = [];
  const out: TrailRequest[] = [];
  o.onProgress?.('Reading access requests...');
  const read = async (query: Record<string, string>) => {
    for await (const r of pageList(t, '/access-request-status/v1', query, { max: o.max ?? 50_000 })) {
      const created = Date.parse(String(r['created'] ?? ''));
      if (!Number.isFinite(created) || created < since) continue;
      const x = trailOf(r);
      if (item && !x.access.toLowerCase().includes(item)) continue;
      if (person && ![x.requestedFor, x.requestedBy].some((p) => p?.toLowerCase().includes(person))) continue;
      out.push(x);
    }
  };
  try {
    await read({ filters: `created ge "${isoSecond(since)}"`, sorters: '-created' });
  } catch (e) {
    if ((e as { status?: number }).status !== 400) throw e;
    out.length = 0;
    notes.push('This tenant does not accept a date filter on access request status, so every request was read and filtered here.');
    await read({});
  }
  out.sort((a, b) => b.submitted.localeCompare(a.submitted));
  const totals = { requests: out.length, completed: 0, rejected: 0, cancelled: 0, failed: 0, open: 0, withoutApproval: 0, decisionsWithComment: 0, decisions: 0 };
  for (const r of out) {
    totals[r.outcome]++;
    if (!r.steps.length) totals.withoutApproval++;
    for (const s of r.steps) {
      if (s.decision === 'APPROVED' || s.decision === 'REJECTED') {
        totals.decisions++;
        if (s.comment) totals.decisionsWithComment++;
      }
    }
  }
  if (!out.length) notes.push(`No access requests matched in the last ${days} days, or this sign-in only sees its own requests (an org admin sees everyone’s).`);
  notes.push('From the Access Request Status API. Requests without approval steps were auto-approved or needed no approval.');
  return { days, item: o.item, person: o.person, totals, requests: out, notes };
}

/** One row per approval step (or one row for a request without steps), for CSV and Excel. */
export function trailRows(tr: RequestTrail): (string | number | null)[][] {
  const rows: (string | number | null)[][] = [];
  for (const r of tr.requests) {
    const base = [r.submitted.slice(0, 19).replace('T', ' '), r.requestedFor ?? null, r.requestedBy ?? null, r.access, r.accessType ?? null, r.requestType ?? null, r.requesterComment ?? null];
    const tail = [r.state, r.errors.join('; ') || null, r.id];
    if (!r.steps.length) rows.push([...base, null, null, null, 'No approval step', null, null, ...tail]);
    for (const s of r.steps) rows.push([...base, s.step, s.approver ?? null, s.scheme ?? null, s.decision, s.decided ? s.decided.slice(0, 19).replace('T', ' ') : null, s.comment ?? null, ...tail]);
  }
  return rows;
}
export const TRAIL_HEADERS = ['Submitted', 'Requested for', 'Requested by', 'Access', 'Access type', 'Request type', 'Requester comment', 'Step', 'Approver', 'Approver kind', 'Decision', 'Decided', 'Approver comment', 'Final state', 'Errors', 'Request ID'];

// ------------------------------------------------------------ approver chain

export interface ChainRow {
  type: 'Access profile' | 'Role' | 'Entitlement';
  id: string;
  name: string;
  source?: string;
  owner?: string;
  requestable: boolean;
  request: string[];
  revoke: string[];
  commentsRequired: boolean;
  flags: string[];
}

export interface ApproverChain {
  rows: ChainRow[];
  totals: { accessProfiles: number; roles: number; entitlements: number; requestable: number; noApproval: number; flagged: number };
  notes: string[];
}

const KIND: Record<string, string> = {
  APP_OWNER: 'App owner',
  OWNER: 'Owner',
  ROLE_OWNER: 'Role owner',
  ACCESS_PROFILE_OWNER: 'Access profile owner',
  ENTITLEMENT_OWNER: 'Entitlement owner',
  SOURCE_OWNER: 'Source owner',
  MANAGER: 'Manager of the person',
  GOVERNANCE_GROUP: 'Governance group',
  WORKFLOW: 'Workflow',
};

interface Ctx {
  groups: Map<string, { name: string; members?: number }>;
  sourceOwners: Map<string, string | undefined>;
}

/** Turns approvalSchemes into readable steps and flags the ones that cannot reach anyone. */
export function describeSchemes(schemes: unknown, owner: string | undefined, sourceId: string | undefined, ctx: Ctx, flags: string[], what: string): string[] {
  return arr(schemes).map(obj).map((s, i) => {
    const kind = String(s['approverType'] ?? '?').toUpperCase();
    const id = str(s['approverId']);
    const label = KIND[kind] ?? kind;
    let who: string | undefined;
    if (kind === 'GOVERNANCE_GROUP') {
      const g = id ? ctx.groups.get(id) : undefined;
      if (!g) flags.push(`${what} step ${i + 1}: the governance group ${id ?? '(none)'} no longer exists`);
      else if (g.members === 0) flags.push(`${what} step ${i + 1}: governance group “${g.name}” has no members`);
      who = g?.name ?? id;
    } else if (kind === 'OWNER' || kind === 'ROLE_OWNER' || kind === 'ACCESS_PROFILE_OWNER' || kind === 'ENTITLEMENT_OWNER') {
      if (!owner) flags.push(`${what} step ${i + 1}: goes to the owner, but there is no owner`);
      who = owner;
    } else if (kind === 'SOURCE_OWNER') {
      const so = sourceId ? ctx.sourceOwners.get(sourceId) : undefined;
      if (sourceId && !so) flags.push(`${what} step ${i + 1}: goes to the source owner, but the source has no owner`);
      who = so;
    } else if (kind === 'WORKFLOW') who = id;
    return `${i + 1}. ${label}${who ? `: ${who}` : ''}`;
  });
}

function chainRow(type: ChainRow['type'], x: Record<string, unknown>, cfg: Record<string, unknown>, ctx: Ctx, requestable: boolean, sourceId?: string, sourceName?: string): ChainRow {
  const flags: string[] = [];
  const owner = refName(x['owner']);
  const req = obj(cfg['accessRequestConfig']);
  const rev = obj(cfg['revocationRequestConfig']);
  const request = describeSchemes(req['approvalSchemes'], owner, sourceId, ctx, flags, 'Request');
  const revoke = describeSchemes(rev['approvalSchemes'], owner, sourceId, ctx, flags, 'Revoke');
  if (requestable && !request.length) flags.push('Requestable with no approval step: every request is granted automatically');
  if (requestable && !owner) flags.push('Requestable but has no owner');
  return {
    type,
    id: String(x['id'] ?? ''),
    name: String(x['name'] ?? x['displayName'] ?? x['value'] ?? x['id']),
    source: sourceName,
    owner,
    requestable,
    request,
    revoke,
    commentsRequired: req['commentsRequired'] === true || req['requestCommentRequired'] === true || req['requestCommentsRequired'] === true,
    flags,
  };
}

export async function approverChain(t: Transport, o: { maxEntitlements?: number; onProgress?: (m: string) => void } = {}): Promise<ApproverChain> {
  const notes: string[] = [];
  const ctx: Ctx = { groups: new Map(), sourceOwners: new Map() };
  o.onProgress?.('Reading governance groups and sources...');
  try {
    for await (const g of pageList(t, '/workgroups/v1', {})) ctx.groups.set(String(g['id']), { name: String(g['name'] ?? g['id']), members: typeof g['memberCount'] === 'number' ? (g['memberCount'] as number) : undefined });
  } catch (e) {
    notes.push(`Governance groups could not be read (${reason(e)}), so group names show as IDs and “group no longer exists” may be wrong.`);
  }
  for await (const s of pageList(t, '/sources/v1', {})) ctx.sourceOwners.set(String(s['id']), refName(s['owner']));
  const rows: ChainRow[] = [];
  o.onProgress?.('Reading access profiles...');
  let aps = 0;
  for await (const ap of pageList(t, '/access-profiles/v1', {}, { max: 50_000 })) {
    aps++;
    const src = obj(ap['source']);
    rows.push(chainRow('Access profile', ap, ap, ctx, ap['requestable'] === true, str(src['id']), refName(src)));
  }
  o.onProgress?.('Reading roles...');
  let roles = 0;
  for await (const r of pageList(t, '/roles/v1', {}, { max: 50_000 })) {
    roles++;
    rows.push(chainRow('Role', r, r, ctx, r['requestable'] === true));
  }
  let ents = 0;
  const maxEnt = o.maxEntitlements ?? 300;
  if (maxEnt > 0) {
    o.onProgress?.('Reading requestable entitlements...');
    try {
      const list: Record<string, unknown>[] = [];
      for await (const e of pageList(t, '/entitlements/v1', { filters: 'requestable eq true' }, { max: maxEnt + 1 })) list.push(e);
      if (list.length > maxEnt) notes.push(`More than ${maxEnt} requestable entitlements: the first ${maxEnt} are shown (each needs its own call).`);
      for (const e of list.slice(0, maxEnt)) {
        o.onProgress?.(`Reading approval settings of entitlements (${ents + 1} of ${Math.min(list.length, maxEnt)})...`);
        const src = obj(e['source']);
        try {
          const res = await t.request({ method: 'GET', path: `/entitlements/v1/${encodeURIComponent(String(e['id']))}/entitlement-request-config` });
          rows.push(chainRow('Entitlement', e, obj(res.data), ctx, true, str(src['id']), refName(src)));
          ents++;
        } catch (err) {
          notes.push(`Entitlement approval settings could not be read (${reason(err)}); entitlements are left out.`);
          break;
        }
      }
    } catch (e) {
      notes.push(`Requestable entitlements could not be listed (${reason(e)}); entitlements are left out.`);
    }
  }
  rows.sort((a, b) => b.flags.length - a.flags.length || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  const requestable = rows.filter((r) => r.requestable);
  return {
    rows,
    totals: { accessProfiles: aps, roles, entitlements: ents, requestable: requestable.length, noApproval: requestable.filter((r) => !r.request.length).length, flagged: rows.filter((r) => r.flags.length).length },
    notes,
  };
}

// ------------------------------------------------------------ account expiry

export interface ExpiryRow {
  account: string;
  person?: string;
  source: string;
  expires: string;
  daysLeft: number;
  disabled: boolean;
  raw: string;
}

export interface AccountExpiry {
  days: number;
  attribute: string;
  rows: ExpiryRow[];
  totals: { accounts: number; withDate: number; never: number; unreadable: number; expiring: number; expiredEnabled: number };
  unreadableSamples: string[];
  notes: string[];
}

/** Reads an expiry value; "never" values (0, AD maximum, empty) give null. */
export function parseExpiry(v: unknown): Date | null | 'unreadable' {
  if (v === null || v === undefined || v === '') return null;
  const s = String(Array.isArray(v) ? v[0] : v).trim();
  if (/^(0|9223372036854775807|-1|never)$/i.test(s)) return null;
  const d = parseLoginDate(s);
  if (d) return d;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return new Date(Date.UTC(+m[3]!, +m[1]! - 1, +m[2]!));
  if (/^\d+$/.test(s) && Number(s) > 1e16) return null;
  return 'unreadable';
}

export async function accountExpiry(
  t: Transport,
  o: { now?: Date; days?: number; sourceIds: string[]; attribute?: string; onProgress?: (m: string) => void },
): Promise<AccountExpiry> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const attribute = o.attribute?.trim() || 'accountExpires';
  const notes: string[] = [];
  const rows: ExpiryRow[] = [];
  const totals = { accounts: 0, withDate: 0, never: 0, unreadable: 0, expiring: 0, expiredEnabled: 0 };
  const unreadable: string[] = [];
  const names = new Map<string, string>();
  for await (const s of pageList(t, '/sources/v1', {})) names.set(String(s['id']), String(s['name'] ?? s['id']));
  for (const id of o.sourceIds) {
    const source = names.get(id) ?? id;
    o.onProgress?.(`Reading accounts on ${source}...`);
    for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(id)}` }, { max: 500_000 })) {
      totals.accounts++;
      const attrs = obj(a['attributes']);
      const key = attribute in attrs ? attribute : Object.keys(attrs).find((k) => k.toLowerCase() === attribute.toLowerCase());
      const v = key === undefined ? undefined : attrs[key];
      const d = parseExpiry(v);
      if (d === null) {
        totals.never++;
        continue;
      }
      if (d === 'unreadable') {
        totals.unreadable++;
        if (unreadable.length < 5) unreadable.push(String(v));
        continue;
      }
      totals.withDate++;
      const left = Math.floor((d.getTime() - now.getTime()) / DAY);
      const disabled = a['disabled'] === true;
      if (left > days) continue;
      if (left < 0 && disabled) continue;
      if (left < 0) totals.expiredEnabled++;
      else totals.expiring++;
      rows.push({ account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), person: refName(a['identity']) ?? str(a['identityName']), source, expires: d.toISOString().slice(0, 10), daysLeft: left, disabled, raw: String(v) });
    }
  }
  rows.sort((a, b) => a.daysLeft - b.daysLeft || a.account.localeCompare(b.account));
  if (!totals.withDate) notes.push(`No account had a readable date in “${attribute}”. Check the attribute name in the source’s account schema.`);
  if (totals.unreadable) notes.push(`${totals.unreadable} value${totals.unreadable > 1 ? 's' : ''} could not be read as a date, for example: ${unreadable.join(', ')}.`);
  notes.push('Accounts that already expired are listed only while still enabled in ISC: the application may still accept them, or the account was never disabled.');
  return { days, attribute, rows, totals, unreadableSamples: unreadable, notes };
}

// ------------------------------------------------------------ revokes not done

export interface RevokeRow {
  campaign: string;
  certification: string;
  reviewer?: string;
  person: string;
  personId: string;
  access: string;
  accessType: string;
  signedOff?: string;
  daysSinceSignOff: number | null;
  status: 'still held' | 'not signed off';
  alsoFromRole: boolean;
}

export interface RevokesNotDone {
  campaigns: number;
  rows: RevokeRow[];
  totals: { revokes: number; removed: number; stillHeld: number; notSignedOff: number };
  notes: string[];
}

export async function revokesNotDone(t: Transport, o: { now?: Date; days?: number; maxCampaigns?: number; onProgress?: (m: string) => void } = {}): Promise<RevokesNotDone> {
  const now = o.now ?? new Date();
  const days = o.days ?? 90;
  const notes: string[] = [];
  type Pending = Omit<RevokeRow, 'status' | 'alsoFromRole'> & { accessId: string; signed: boolean };
  const pending: Pending[] = [];
  let campaigns = 0;
  const camps: Record<string, unknown>[] = [];
  for await (const c of pageList(t, '/campaigns/v1', {})) {
    const st = String(c['status'] ?? '').toUpperCase();
    const when = Date.parse(String(c['created'] ?? ''));
    if ((st === 'ACTIVE' || st === 'COMPLETED') && (!Number.isFinite(when) || when >= now.getTime() - days * DAY)) camps.push(c);
  }
  const max = o.maxCampaigns ?? 30;
  if (camps.length > max) notes.push(`${camps.length} campaigns in the period: the newest ${max} were checked.`);
  camps.sort((a, b) => String(b['created'] ?? '').localeCompare(String(a['created'] ?? '')));
  for (const c of camps.slice(0, max)) {
    campaigns++;
    const cname = String(c['name'] ?? c['id']);
    o.onProgress?.(`Reading revokes in ${cname}...`);
    for await (const cert of pageList(t, '/certifications/v1', { filters: `campaign.id eq ${JSON.stringify(String(c['id']))}` })) {
      const signedAt = str(cert['signed']);
      for await (const it of pageList(t, `/certifications/v1/${encodeURIComponent(String(cert['id']))}/access-review-items`)) {
        if (String(it['decision'] ?? '').toUpperCase() !== 'REVOKE') continue;
        const acc = obj(obj(it['accessSummary'])['access']);
        const who = obj(it['identitySummary']);
        const personId = str(who['identityId']) ?? str(who['id']);
        if (!personId || !str(acc['id'])) continue;
        const ms = signedAt ? Date.parse(signedAt) : NaN;
        pending.push({
          campaign: cname,
          certification: String(cert['name'] ?? cert['id']),
          reviewer: refName(cert['reviewer']),
          person: String(who['name'] ?? personId),
          personId,
          access: String(acc['name'] ?? acc['id']),
          accessType: String(acc['type'] ?? '?'),
          signedOff: signedAt,
          daysSinceSignOff: Number.isFinite(ms) ? Math.floor((now.getTime() - ms) / DAY) : null,
          accessId: String(acc['id']),
          signed: Number.isFinite(ms),
        });
      }
    }
  }
  // What each person holds now, read from search in batches.
  const holds = new Map<string, { ids: Set<string>; roleOrProfile: boolean }>();
  const ids = [...new Set(pending.map((p) => p.personId))];
  for (let i = 0; i < ids.length; i += 50) {
    o.onProgress?.(`Checking current access (${Math.min(i + 50, ids.length)} of ${ids.length} people)...`);
    const batch = ids.slice(i, i + 50);
    for await (const d of pageSearch(t, ['identities'], `id:(${batch.map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'access'], max: 100 })) {
      const access = arr(d['access']).map(obj);
      holds.set(String(d['id']), { ids: new Set(access.map((a) => String(a['id']))), roleOrProfile: access.some((a) => a['type'] === 'ROLE' || a['type'] === 'ACCESS_PROFILE') });
    }
  }
  const rows: RevokeRow[] = [];
  let removed = 0;
  for (const { accessId, signed, ...row } of pending) {
    const h = holds.get(row.personId);
    if (!h || !h.ids.has(accessId)) {
      removed++;
      continue;
    }
    rows.push({ ...row, status: signed ? 'still held' : 'not signed off', alsoFromRole: row.accessType === 'ENTITLEMENT' && h.roleOrProfile });
  }
  rows.sort((a, b) => Number(b.status === 'still held') - Number(a.status === 'still held') || (b.daysSinceSignOff ?? -1) - (a.daysSinceSignOff ?? -1));
  const stillHeld = rows.filter((r) => r.status === 'still held').length;
  notes.push('ISC removes revoked access only after the reviewer signs off. “Still held” items were signed off but the person still has them: the removal failed, is still running, or the item is also granted another way (a role, an access profile or a direct assignment).');
  if (!pending.length) notes.push(`No revoke decisions in the campaigns of the last ${days} days that this sign-in can see (a certification admin sees all).`);
  return { campaigns, rows, totals: { revokes: pending.length, removed, stillHeld, notSignedOff: rows.length - stillHeld }, notes };
}

// ------------------------------------------------------------ person timeline

export interface TimelineEntry {
  when: string;
  kind: 'Identity' | 'Lifecycle' | 'Audit event' | 'Account change' | 'Access request';
  what: string;
  detail?: string;
  status?: string;
  failed: boolean;
}

/** Puts what person lookup already read into one chronological list, newest first. */
export function personTimeline(d: PersonDetail): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  if (d.created) out.push({ when: d.created, kind: 'Identity', what: 'Identity created in ISC', detail: d.authoritativeSource ? `from ${d.authoritativeSource}` : undefined, failed: false });
  for (const e of d.events) {
    if (!e.created) continue;
    const lifecycle = /lifecycle|attribute.?change|identity.?(attribute|state)/i.test(e.name ?? '');
    out.push({ when: e.created, kind: lifecycle ? 'Lifecycle' : 'Audit event', what: e.name ?? 'Event', detail: e.actor ? `by ${e.actor}` : undefined, status: e.status, failed: /fail/i.test(e.status ?? '') });
  }
  for (const a of d.activities) {
    if (!a.created) continue;
    out.push({ when: a.created, kind: 'Account change', what: `${a.action ?? 'Change'}${a.sources ? ` on ${a.sources}` : ''}`, detail: a.errors[0], status: a.status, failed: a.errors.length > 0 || /fail|error/i.test(a.status ?? '') });
  }
  for (const r of d.requests) {
    if (!r.created) continue;
    out.push({ when: r.created, kind: 'Access request', what: `${r.name ?? 'Access'}${r.type ? ` (${r.type})` : ''}`, status: r.state, failed: /ERROR|FAILED|NOT_ALL/i.test(r.state ?? '') });
  }
  return out.sort((a, b) => b.when.localeCompare(a.when));
}
