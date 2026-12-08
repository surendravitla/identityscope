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
import type { PersonDetail } from './lookup.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import { plainReason } from './plain.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['name']) ?? str(obj(v)['displayName']);
const reason = plainReason;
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
  approvers: ApproverSpeed[];
  notes: string[];
}

export interface ApproverSpeed {
  approver: string;
  decided: number;
  medianHours: number | null;
  slowestHours: number | null;
  waiting: number;
  oldestWaitingDays: number | null;
}

/**
 * How long each approver takes. A step starts when the step before it was decided
 * (or when the request was submitted) and ends when the approver decided.
 */
export function approvalSpeed(requests: TrailRequest[], now: Date): ApproverSpeed[] {
  const by = new Map<string, { hours: number[]; waiting: number[] }>();
  for (const r of requests) {
    let start = Date.parse(r.submitted);
    for (const s of r.steps) {
      const who = s.approver ?? '?';
      const g = by.get(who) ?? { hours: [], waiting: [] };
      const end = s.decided ? Date.parse(s.decided) : NaN;
      if ((s.decision === 'APPROVED' || s.decision === 'REJECTED') && Number.isFinite(end) && Number.isFinite(start)) {
        g.hours.push(Math.max(0, (end - start) / 3_600_000));
        start = end;
      } else if (s.decision === 'PENDING' && r.outcome === 'open' && Number.isFinite(start)) {
        g.waiting.push(Math.max(0, (now.getTime() - start) / DAY));
        by.set(who, g);
        break;
      }
      by.set(who, g);
    }
  }
  const med = (xs: number[]) => {
    const v = [...xs].sort((a, b) => a - b);
    const m = v.length >> 1;
    return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
  };
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return [...by.entries()]
    .map(([approver, g]) => ({ approver, decided: g.hours.length, medianHours: g.hours.length ? r1(med(g.hours)) : null, slowestHours: g.hours.length ? r1(Math.max(...g.hours)) : null, waiting: g.waiting.length, oldestWaitingDays: g.waiting.length ? Math.floor(Math.max(...g.waiting)) : null }))
    .filter((a) => a.decided || a.waiting)
    .sort((a, b) => (b.oldestWaitingDays ?? -1) - (a.oldestWaitingDays ?? -1) || (b.medianHours ?? 0) - (a.medianHours ?? 0));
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
    if (!out.length) {
      // Some tenants answer the date filter with nothing instead of an error: read without it to be sure.
      await read({});
      if (out.length) notes.push('The date filter returned nothing on this tenant, so every request was read and filtered here.');
    }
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
  if (!out.length) notes.push(item || person ? `No access request of the last ${days} days matched the filters.` : `ISC returned no access requests for the last ${days} days. Either nothing was requested through ISC in that time (access given by roles, lifecycle states or directly on the source is not a request), or this sign-in only sees its own requests: an org admin’s personal access token sees everyone’s.`);
  notes.push('From the Access Request Status API. Requests without approval steps were auto-approved or needed no approval.');
  return { days, item: o.item, person: o.person, totals, requests: out, approvers: approvalSpeed(out, now), notes };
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
  MANAGER: 'Manager of the identity',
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

export async function approverChain(t: Transport, o: { maxEntitlements?: number; sourceIds?: string[]; onProgress?: (m: string) => void } = {}): Promise<ApproverChain> {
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
  const only = new Set((o.sourceIds ?? []).filter((x) => /^[A-Za-z0-9-]+$/.test(x)));
  o.onProgress?.('Reading access profiles...');
  let aps = 0;
  for await (const ap of pageList(t, '/access-profiles/v1', {}, { max: 50_000 })) {
    const src = obj(ap['source']);
    if (only.size && !only.has(String(src['id'] ?? ''))) continue;
    aps++;
    rows.push(chainRow('Access profile', ap, ap, ctx, ap['requestable'] === true, str(src['id']), refName(src)));
  }
  o.onProgress?.('Reading roles...');
  let roles = 0;
  for await (const r of pageList(t, '/roles/v1', {}, { max: 50_000 })) {
    // Roles belong to no source, so they are left out when sources are chosen.
    if (only.size) break;
    roles++;
    rows.push(chainRow('Role', r, r, ctx, r['requestable'] === true));
  }
  let ents = 0;
  const maxEnt = o.maxEntitlements ?? 300;
  if (maxEnt > 0) {
    o.onProgress?.('Reading requestable entitlements...');
    try {
      const list: Record<string, unknown>[] = [];
      const filters = only.size ? `requestable eq true and source.id in (${[...only].map((x) => JSON.stringify(x)).join(',')})` : 'requestable eq true';
      for await (const e of pageList(t, '/entitlements/v1', { filters }, { max: maxEnt + 1 })) if (!only.size || only.has(String(obj(e['source'])['id'] ?? ''))) list.push(e);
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
  totals: { accounts: number; withDate: number; never: number; missing: number; unreadable: number; expiring: number; expiredEnabled: number };
  unreadableSamples: string[];
  notes: string[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NEVER = /^(0|-1|9223372036854775807|never(\s+expires?)?|none|null|nil|n\/?a|no\s+expir\w*|does\s+not\s+expire|doesn'?t\s+expire|not\s+set|unlimited|indefinite|permanent|false)$/i;

/** A date is only an expiry when it is a real calendar date; year 1601/1970 and far-future years mean "never". */
function sane(d: Date): Date | null | 'unreadable' {
  if (Number.isNaN(d.getTime())) return 'unreadable';
  const y = d.getUTCFullYear();
  return y <= 1970 || y > 2200 ? null : d;
}

/** True when a d/m/y value can only be day-first (first number above 12). */
export function looksDayFirst(v: unknown): boolean {
  const m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-]\d{4}/.exec(String(Array.isArray(v) ? v[0] : v ?? '').trim());
  return !!m && +m[1]! > 12 && +m[2]! <= 12;
}

/**
 * Reads an expiry value in the forms sources send it:
 * never (the word, 0, -1, the AD maximum, year 1601/9999), Active Directory
 * FILETIME, Unix seconds or milliseconds, LDAP generalized time
 * (yyyyMMddHHmmss[.f]Z), yyyyMMdd, ISO dates, yyyy/MM/dd, MM/dd/yyyy or
 * dd/MM/yyyy with or without a time, and dates with a month name
 * (31-Dec-2026, Dec 31, 2026, Thu Dec 31 00:00:00 UTC 2026).
 * null = never expires; 'unreadable' = a value that is none of these.
 */
export function parseExpiry(v: unknown, dayFirst = false): Date | null | 'unreadable' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return null;
  const s = String(Array.isArray(v) ? v[0] : v).trim().replace(/^["']|["']$/g, '');
  if (s === '' || NEVER.test(s)) return null;
  if (/^-?\d+(\.0+)?$/.test(s)) {
    const digits = s.replace(/\.0+$/, '');
    const n = Number(digits);
    if (n <= 0 || n >= 9e18) return null;
    if (digits.length >= 16) return sane(new Date(n / 1e4 - 11_644_473_600_000)); // FILETIME (100 ns since 1601)
    if (digits.length === 14) {
      const g = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(digits)!;
      return sane(new Date(Date.UTC(+g[1]!, +g[2]! - 1, +g[3]!, +g[4]!, +g[5]!, +g[6]!)));
    }
    if (digits.length >= 12) return sane(new Date(n)); // Unix milliseconds
    if (digits.length === 8 && /^(19|2\d)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(digits)) return sane(new Date(Date.UTC(+digits.slice(0, 4), +digits.slice(4, 6) - 1, +digits.slice(6, 8))));
    if (digits.length >= 9) return sane(new Date(n * 1000)); // Unix seconds
    return 'unreadable';
  }
  if (/^\+?\d{5,}-\d{2}-\d{2}/.test(s)) return null; // a five-digit year (AD maximum written as a date)
  let g = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:[.,]\d+)?(?:Z|[+-]\d{4})?$/i.exec(s); // LDAP generalized time
  if (g) return sane(new Date(Date.UTC(+g[1]!, +g[2]! - 1, +g[3]!, +g[4]!, +g[5]!, +g[6]!)));
  const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AP]M)?/i.exec(s);
  let hh = time ? +time[1]! : 0;
  if (time?.[4] && /pm/i.test(time[4]) && hh < 12) hh += 12;
  if (time?.[4] && /am/i.test(time[4]) && hh === 12) hh = 0;
  const at = (y: number, mo: number, d: number) => (mo < 1 || mo > 12 || d < 1 || d > 31 ? ('unreadable' as const) : sane(new Date(Date.UTC(y, mo - 1, d, hh, time ? +time[2]! : 0, time?.[3] ? +time[3] : 0))));
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return sane(new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`)); // ISO with time
  g = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?!\d)/.exec(s); // yyyy-MM-dd, yyyy/MM/dd
  if (g) return at(+g[1]!, +g[2]!, +g[3]!);
  g = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?!\d)/.exec(s); // MM/dd/yyyy or dd/MM/yyyy
  if (g) {
    const [a1, b1] = [+g[1]!, +g[2]!];
    return a1 > 12 || (dayFirst && b1 <= 12) ? at(+g[3]!, b1, a1) : at(+g[3]!, a1, b1);
  }
  const mon = /[a-z]{3,}/gi;
  for (let w = mon.exec(s); w; w = mon.exec(s)) {
    const mi = MONTHS.indexOf(w[0].slice(0, 3).toLowerCase());
    if (mi < 0) continue;
    const rest = s.replace(time?.[0] ?? '\u0000', ' ');
    const year = /(?<!\d)(\d{4})(?!\d)/.exec(rest);
    const day = /(?<!\d)(\d{1,2})(?!\d)/.exec(rest.replace(year?.[0] ?? '\u0000', ' '));
    if (year && day) return at(+year[1]!, mi + 1, +day[1]!);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? 'unreadable' : sane(d);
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
  const totals = { accounts: 0, withDate: 0, never: 0, missing: 0, unreadable: 0, expiring: 0, expiredEnabled: 0 };
  const unreadable: string[] = [];
  const neverValues = new Map<string, number>();
  const otherNames = new Map<string, number>();
  const names = new Map<string, string>();
  for await (const s of pageList(t, '/sources/v1', {})) names.set(String(s['id']), String(s['name'] ?? s['id']));
  for (const id of o.sourceIds) {
    const source = names.get(id) ?? id;
    o.onProgress?.(`Reading accounts on ${source}...`);
    const held: { a: Record<string, unknown>; v: unknown }[] = [];
    for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(id)}` }, { max: 500_000 })) {
      totals.accounts++;
      const attrs = obj(a['attributes']);
      const key = attribute in attrs ? attribute : Object.keys(attrs).find((k) => k.toLowerCase() === attribute.toLowerCase());
      const v = key === undefined ? undefined : attrs[key];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) {
        totals.missing++;
        if (key === undefined) for (const k of Object.keys(attrs)) if (/expir|enddate|end_date|valid|until|termin/i.test(k)) otherNames.set(k, (otherNames.get(k) ?? 0) + 1);
        continue;
      }
      held.push({ a: { name: a['name'], nativeIdentity: a['nativeIdentity'], id: a['id'], identity: a['identity'], identityName: a['identityName'], disabled: a['disabled'] }, v });
    }
    // 31/12/2026 anywhere on the source means the source writes the day first.
    const dayFirst = held.some((h) => looksDayFirst(h.v));
    for (const { a, v } of held) {
      const d = parseExpiry(v, dayFirst);
      if (d === null) {
        totals.never++;
        const raw = String(Array.isArray(v) ? v[0] : v).slice(0, 40);
        neverValues.set(raw, (neverValues.get(raw) ?? 0) + 1);
        continue;
      }
      if (d === 'unreadable') {
        totals.unreadable++;
        if (unreadable.length < 5 && !unreadable.includes(String(v))) unreadable.push(String(v).slice(0, 60));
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
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
  if (totals.accounts && totals.missing === totals.accounts) {
    const others = top(otherNames).map(([k]) => k);
    notes.push(`No account has a value in “${attribute}”: the attribute is not in the account schema of the chosen source, or it is empty everywhere.${others.length ? ` Attributes that look like an end date on these accounts: ${others.join(', ')}.` : ''}`);
  } else if (!totals.withDate && totals.never) notes.push(`Every account with a value in “${attribute}” is set to never expire (${top(neverValues).map(([k, n]) => `“${k}” on ${n}`).join(', ')}).`);
  else if (totals.never) notes.push(`Counted as never expiring: ${top(neverValues).map(([k, n]) => `“${k}” on ${n}`).join(', ')}.`);
  if (totals.unreadable) notes.push(`${totals.unreadable} value${totals.unreadable > 1 ? 's' : ''} could not be read as a date, for example: ${unreadable.join(', ')}. Send these examples to have the format added.`);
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
    o.onProgress?.(`Checking current access (${Math.min(i + 50, ids.length)} of ${ids.length} identities)...`);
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
  notes.push('ISC removes revoked access only after the reviewer signs off. “Still held” items were signed off but the identity still has them: the removal failed, is still running, or the item is also granted another way (a role, an access profile or a direct assignment).');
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
