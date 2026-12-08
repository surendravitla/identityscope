/**
 * Early warnings: things that quietly go wrong on a date or stall without
 * anyone noticing. Access that ISC will remove, reviews and approvals waiting
 * on people who left, certification deadlines, admin rights in ISC itself,
 * gaps in the access catalog, people past their end date, and how the
 * identity count grows. Read-only: search and list calls only.
 */
import { parseLoginDate } from './insights.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import { plainReason } from './plain.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
const reason = plainReason;

export type PersonStatus = 'active' | 'left' | 'no longer in ISC';

interface Person {
  id: string;
  name: string;
  email?: string;
  status: PersonStatus;
  lifecycle?: string;
  manager?: string;
}

function personOf(d: Record<string, unknown>): Person {
  const lc = str(obj(d['attributes'])['cloudLifecycleState']);
  return {
    id: String(d['id']),
    name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']),
    email: str(d['email']),
    lifecycle: lc,
    status: d['inactive'] === true || LEFT.test(lc ?? '') ? 'left' : 'active',
    manager: str(obj(d['manager'])['displayName']) ?? str(obj(d['manager'])['name']),
  };
}

const PERSON_FIELDS = ['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'manager'];
const quote = (x: string) => JSON.stringify(x);

/** Looks people up by ID; IDs that are not found are "no longer in ISC". */
export async function peopleById(t: Transport, ids: string[]): Promise<Map<string, Person>> {
  const out = new Map<string, Person>();
  const want = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < want.length; i += 100) {
    const chunk = want.slice(i, i + 100);
    for await (const d of pageSearch(t, ['identities'], `id:(${chunk.map(quote).join(' OR ')})`, { fields: PERSON_FIELDS, includeNested: false })) {
      if (chunk.includes(String(d['id']))) out.set(String(d['id']), personOf(d));
    }
  }
  for (const id of want) if (!out.has(id)) out.set(id, { id, name: id, status: 'no longer in ISC' });
  return out;
}

/** Looks people up by display name (for records that carry only a name). */
async function peopleByName(t: Transport, names: string[]): Promise<Map<string, Person>> {
  const out = new Map<string, Person>();
  const want = [...new Set(names.filter(Boolean))];
  for (let i = 0; i < want.length; i += 50) {
    const chunk = want.slice(i, i + 50);
    const q = `displayName:(${chunk.map(quote).join(' OR ')}) OR name:(${chunk.map(quote).join(' OR ')})`;
    for await (const d of pageSearch(t, ['identities'], q, { fields: PERSON_FIELDS, includeNested: false })) {
      const p = personOf(d);
      for (const n of chunk) if ((n === str(d['displayName']) || n === str(d['name'])) && !out.has(n)) out.set(n, p);
    }
  }
  for (const n of want) if (!out.has(n)) out.set(n, { id: '', name: n, status: 'no longer in ISC' });
  return out;
}

const daysUntil = (d: Date, now: Date) => Math.ceil((d.getTime() - now.getTime()) / DAY);

// ------------------------------------------------------------ access ending

export interface EndingAccess {
  access: string;
  type: string;
  person: string;
  personStatus?: PersonStatus;
  manager?: string;
  requester?: string;
  removeDate: string;
  daysLeft: number;
}

export interface AccessEnding {
  days: number;
  rows: EndingAccess[];
  byManager: { manager: string; count: number; soonest: number }[];
  notes: string[];
}

/** Access granted through a request with an end date, which ISC removes on that date. */
export async function accessEnding(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<AccessEnding> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const notes: string[] = [];
  const raw: (EndingAccess & { personId?: string })[] = [];
  o.onProgress?.('Reading access requests...');
  for await (const r of pageList(t, '/access-request-status/v1', {}, { max: 50_000 })) {
    const state = String(r['state'] ?? '').toUpperCase();
    if (state !== 'REQUEST_COMPLETED') continue;
    if (String(r['requestType'] ?? 'GRANT_ACCESS').toUpperCase() === 'REVOKE_ACCESS') continue;
    const rd = str(r['removeDate']);
    if (!rd) continue;
    const when = new Date(rd);
    if (Number.isNaN(when.getTime())) continue;
    const left = daysUntil(when, now);
    if (left < 0 || left > days) continue;
    const pf = obj(r['requestedFor']);
    raw.push({
      access: str(r['name']) ?? '?',
      type: (str(r['type']) ?? '').replace(/_/g, ' ').toLowerCase(),
      person: str(pf['name']) ?? '?',
      personId: str(pf['id']),
      requester: str(obj(r['requester'])['name']),
      removeDate: when.toISOString(),
      daysLeft: left,
    });
  }
  if (raw.length) {
    o.onProgress?.('Finding the managers...');
    try {
      const people = await peopleById(t, raw.map((x) => x.personId ?? ''));
      for (const x of raw) {
        const p = x.personId ? people.get(x.personId) : undefined;
        if (p) {
          x.personStatus = p.status;
          if (p.status !== 'no longer in ISC') x.person = p.name;
          x.manager = p.manager;
        }
      }
    } catch (e) {
      notes.push(`Managers: ${reason(e)}; they are not shown.`);
    }
  }
  const rows = raw.map(({ personId: _p, ...x }) => x).sort((a, b) => a.daysLeft - b.daysLeft || a.person.localeCompare(b.person));
  const m = new Map<string, { manager: string; count: number; soonest: number }>();
  for (const x of rows) {
    const k = x.manager ?? '(no manager)';
    const e = m.get(k) ?? { manager: k, count: 0, soonest: x.daysLeft };
    e.count++;
    e.soonest = Math.min(e.soonest, x.daysLeft);
    m.set(k, e);
  }
  return { days, rows, byManager: [...m.values()].sort((a, b) => a.soonest - b.soonest || b.count - a.count), notes };
}

// ------------------------------------------------------------ certifications: reminders and stuck reviews

export interface OpenReview {
  campaign: string;
  certification: string;
  reviewer: string;
  reviewerEmail?: string;
  reviewerStatus?: PersonStatus;
  due?: string;
  daysLeft: number | null;
  decisionsLeft: number | null;
  decisionsTotal: number | null;
}

async function openReviews(t: Transport, now: Date): Promise<{ reviews: (OpenReview & { reviewerId?: string })[] }> {
  const reviews: (OpenReview & { reviewerId?: string })[] = [];
  for await (const c of pageList(t, '/certifications/v1', {})) {
    if (c['completed'] === true || str(c['signed'])) continue;
    const rv = obj(c['reviewer']);
    const due = str(c['due']);
    const made = Number(c['decisionsMade']);
    const total = Number(c['decisionsTotal']);
    reviews.push({
      campaign: str(obj(c['campaign'])['name']) ?? '?',
      certification: str(c['name']) ?? String(c['id']),
      reviewer: str(rv['name']) ?? 'Unknown reviewer',
      reviewerId: str(rv['type']) && str(rv['type']) !== 'IDENTITY' ? undefined : str(rv['id']),
      reviewerEmail: str(rv['email']),
      due,
      daysLeft: due ? daysUntil(new Date(due), now) : null,
      decisionsLeft: Number.isFinite(total) && Number.isFinite(made) ? Math.max(0, total - made) : null,
      decisionsTotal: Number.isFinite(total) ? total : null,
    });
  }
  return { reviews };
}

export interface ReviewerReminders {
  days: number;
  reviewers: { reviewer: string; email?: string; status?: PersonStatus; certifications: number; decisionsLeft: number; soonest: number | null; campaigns: string[] }[];
  rows: OpenReview[];
  emails: string[];
  notes: string[];
}

/** Open certifications due within N days (or overdue), grouped by reviewer, to send reminders. */
export async function reviewerReminders(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<ReviewerReminders> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const notes: string[] = [];
  o.onProgress?.('Reading open certifications...');
  const { reviews } = await openReviews(t, now);
  const due = reviews.filter((r) => r.daysLeft !== null && r.daysLeft <= days);
  try {
    const people = await peopleById(t, due.map((r) => r.reviewerId ?? ''));
    for (const r of due) if (r.reviewerId) r.reviewerStatus = people.get(r.reviewerId)?.status;
  } catch (e) {
    notes.push(`Reviewers: ${reason(e)}; whether they are still here is not shown.`);
  }
  const g = new Map<string, ReviewerReminders['reviewers'][number]>();
  for (const r of due) {
    const e = g.get(r.reviewer) ?? { reviewer: r.reviewer, email: r.reviewerEmail, status: r.reviewerStatus, certifications: 0, decisionsLeft: 0, soonest: null, campaigns: [] };
    e.certifications++;
    e.decisionsLeft += r.decisionsLeft ?? 0;
    e.soonest = e.soonest === null ? r.daysLeft : Math.min(e.soonest, r.daysLeft ?? e.soonest);
    if (!e.campaigns.includes(r.campaign)) e.campaigns.push(r.campaign);
    g.set(r.reviewer, e);
  }
  const reviewers = [...g.values()].sort((a, b) => (a.soonest ?? 0) - (b.soonest ?? 0) || b.decisionsLeft - a.decisionsLeft);
  const rows = due.map(({ reviewerId: _r, ...x }) => x).sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
  const emails = [...new Set(reviewers.filter((r) => r.email && r.status !== 'left' && r.status !== 'no longer in ISC').map((r) => r.email!))];
  return { days, reviewers, rows, emails, notes };
}

// ------------------------------------------------------------ stuck on people who left

export interface StuckItem {
  kind: 'Certification review' | 'Access request approval';
  item: string;
  waitingOn: string;
  status: PersonStatus;
  /** Days until due (reviews) or days waiting (approvals). */
  detail: string;
  days: number | null;
}

export interface StuckOnLeavers {
  rows: StuckItem[];
  totals: { reviews: number; approvals: number };
  notes: string[];
}

const OPEN_REQUEST = new Set(['EXECUTING', 'PENDING', '']);

/** Open reviews and pending approvals whose reviewer or approver has left: they will not move until reassigned. */
export async function stuckOnLeavers(t: Transport, o: { now?: Date; onProgress?: (m: string) => void } = {}): Promise<StuckOnLeavers> {
  const now = o.now ?? new Date();
  const notes: string[] = [];
  const rows: StuckItem[] = [];

  o.onProgress?.('Reading open certifications...');
  try {
    const { reviews } = await openReviews(t, now);
    const people = await peopleById(t, reviews.map((r) => r.reviewerId ?? ''));
    for (const r of reviews) {
      const p = r.reviewerId ? people.get(r.reviewerId) : undefined;
      if (!p || p.status === 'active') continue;
      rows.push({
        kind: 'Certification review',
        item: `${r.campaign}: ${r.certification}${r.decisionsLeft !== null ? ` (${r.decisionsLeft} decisions left)` : ''}`,
        waitingOn: r.reviewer,
        status: p.status,
        detail: r.daysLeft === null ? 'no due date' : r.daysLeft < 0 ? `overdue ${-r.daysLeft} days` : `due in ${r.daysLeft} days`,
        days: r.daysLeft,
      });
    }
  } catch (e) {
    notes.push(`Certifications: ${reason(e)}.`);
  }

  o.onProgress?.('Reading pending access requests...');
  try {
    const pending: { item: string; ownerId?: string; ownerName?: string; age: number }[] = [];
    // ISC documents one state filter for this list, "request-state=EXECUTING": a request waiting
    // on an approver is still executing, so only those are read instead of every request ever made.
    for await (const r of pageList(t, '/access-request-status/v1', { 'request-state': 'EXECUTING' }, { max: 50_000 })) {
      if (!OPEN_REQUEST.has(String(r['state'] ?? '').toUpperCase())) continue;
      const created = str(r['created']) ? new Date(String(r['created'])) : now;
      for (const a of arr(r['approvalDetails']).map(obj)) {
        if (String(a['status'] ?? '').toUpperCase() !== 'PENDING') continue;
        const owner = obj(a['currentOwner']);
        if (str(owner['type']) && str(owner['type']) !== 'IDENTITY') continue; // governance groups have several members
        pending.push({ item: `${str(r['name']) ?? '?'} for ${str(obj(r['requestedFor'])['name']) ?? '?'}`, ownerId: str(owner['id']), ownerName: str(owner['name']), age: Math.max(0, Math.floor((now.getTime() - created.getTime()) / DAY)) });
      }
    }
    const byId = await peopleById(t, pending.map((p) => p.ownerId ?? ''));
    const byName = await peopleByName(t, pending.filter((p) => !p.ownerId).map((p) => p.ownerName ?? ''));
    for (const p of pending) {
      const who = p.ownerId ? byId.get(p.ownerId) : p.ownerName ? byName.get(p.ownerName) : undefined;
      if (!who || who.status === 'active') continue;
      rows.push({ kind: 'Access request approval', item: p.item, waitingOn: p.ownerName ?? who.name, status: who.status, detail: `waiting ${p.age} days`, days: p.age });
    }
  } catch (e) {
    notes.push(`Access requests: ${reason(e)}.`);
  }
  rows.sort((a, b) => a.kind.localeCompare(b.kind) || (a.days ?? 0) - (b.days ?? 0));
  return { rows, totals: { reviews: rows.filter((r) => r.kind === 'Certification review').length, approvals: rows.filter((r) => r.kind === 'Access request approval').length }, notes };
}

// ------------------------------------------------------------ admin rights in ISC

export const USER_LEVELS: Record<string, string> = {
  ORG_ADMIN: 'Org admin',
  CERT_ADMIN: 'Certification admin',
  HELPDESK: 'Help desk',
  DASHBOARD: 'Dashboard',
  REPORT_ADMIN: 'Report admin',
  ROLE_ADMIN: 'Role admin',
  ROLE_SUBADMIN: 'Role sub-admin',
  SOURCE_ADMIN: 'Source admin',
  SOURCE_SUBADMIN: 'Source sub-admin',
  SAAS_MANAGEMENT_ADMIN: 'SaaS management admin',
  SAAS_MANAGEMENT_READER: 'SaaS management reader',
  das: 'Data access security',
};

export interface IscAdmin {
  id: string;
  person: string;
  email?: string;
  status: PersonStatus;
  lifecycle?: string;
  levels: string[];
  orgAdmin: boolean;
}

export interface IscAdmins {
  rows: IscAdmin[];
  totals: { people: number; orgAdmins: number; left: number };
  byLevel: { level: string; people: number }[];
  notes: string[];
}

/** Who holds user levels in ISC itself (entitlements on the "IdentityNow" source), and who of them has left. */
export async function iscAdmins(t: Transport, o: { onProgress?: (m: string) => void } = {}): Promise<IscAdmins> {
  o.onProgress?.('Searching for ISC user levels...');
  const rows: IscAdmin[] = [];
  const q = '@access(source.name:IdentityNow AND type:ENTITLEMENT)';
  for await (const d of pageSearch(t, ['identities'], q, { includeNested: true, fields: [...PERSON_FIELDS, 'access'] })) {
    const levels = arr(d['access'])
      .map(obj)
      .filter((a) => String(a['type'] ?? '').toUpperCase() === 'ENTITLEMENT' && str(obj(a['source'])['name']) === 'IdentityNow')
      .map((a) => str(a['value']) ?? str(a['name']) ?? '?');
    if (!levels.length) continue;
    const p = personOf(d);
    const uniq = [...new Set(levels)].sort();
    rows.push({ id: p.id, person: p.name, email: p.email, status: p.status, lifecycle: p.lifecycle, levels: uniq, orgAdmin: uniq.includes('ORG_ADMIN') });
  }
  rows.sort((a, b) => Number(b.status !== 'active') - Number(a.status !== 'active') || Number(b.orgAdmin) - Number(a.orgAdmin) || a.person.localeCompare(b.person));
  const lv = new Map<string, number>();
  for (const r of rows) for (const l of r.levels) lv.set(l, (lv.get(l) ?? 0) + 1);
  return {
    rows,
    totals: { people: rows.length, orgAdmins: rows.filter((r) => r.orgAdmin).length, left: rows.filter((r) => r.status !== 'active').length },
    byLevel: [...lv.entries()].map(([level, people]) => ({ level, people })).sort((a, b) => b.people - a.people || a.level.localeCompare(b.level)),
    notes: rows.length ? [] : ['No one with an ISC user level was found. The search needs sp:search:read; if your tenant names the ISC source differently, nothing is found.'],
  };
}

export const levelLabel = (l: string) => USER_LEVELS[l] ?? l;

// ------------------------------------------------------------ access catalog quality

export interface CatalogIssue {
  type: 'Entitlement' | 'Access profile' | 'Role';
  name: string;
  source?: string;
  owner?: string;
  issues: string[];
}

/** A role or access profile nobody holds: a clean-up candidate (or criteria that match nobody). */
export interface UnusedAccess {
  type: 'Access profile' | 'Role';
  name: string;
  source?: string;
  owner?: string;
  requestable: boolean;
  enabled: boolean;
}

export interface CatalogQuality {
  totals: { items: number; complete: number; noDescription: number; noOwner: number; ownerLeft: number; score: number | null; unused?: number; unusedChecked?: number };
  unused?: UnusedAccess[];
  bySource: { source: string; items: number; complete: number; score: number }[];
  rows: CatalogIssue[];
  notes: string[];
}

/** Requestable access without a description, without an owner, or whose owner left: what makes people request the wrong thing and approvals stall. */
/**
 * Roles and access profiles that nobody holds, counted with one search per item (ISC's nested search
 * @access(id:"...")). Roles whose membership criteria match nobody show up here too.
 */
export async function nobodyHolds(t: Transport, notes: string[], onProgress: ((m: string) => void) | undefined, max: number): Promise<{ rows: UnusedAccess[]; checked: number }> {
  const items: (UnusedAccess & { id: string })[] = [];
  for (const [index, type] of [['roles', 'Role'], ['accessprofiles', 'Access profile']] as const) {
    onProgress?.(`Reading all ${type.toLowerCase()}s...`);
    try {
      for await (const d of pageSearch(t, [index], '*', { includeNested: false, max, fields: ['id', 'name', 'displayName', 'owner', 'source', 'requestable', 'enabled'] })) {
        items.push({ id: String(d['id']), type, name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']), source: str(obj(d['source'])['name']), owner: str(obj(d['owner'])['name']), requestable: d['requestable'] === true, enabled: d['enabled'] !== false });
      }
    } catch (e) {
      notes.push(`${type}s nobody has: ${reason(e)}.`);
    }
  }
  const checkable = items.slice(0, max);
  if (items.length > max) notes.push(`Only the first ${max} roles and access profiles were checked for holders.`);
  const rows: UnusedAccess[] = [];
  let checked = 0;
  for (const [i, it] of checkable.entries()) {
    if (i % 25 === 0) onProgress?.(`Counting who holds each role and access profile... ${i} of ${checkable.length}`);
    if (!/^[\w-]+$/.test(it.id)) continue;
    try {
      const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query: `@access(id:"${it.id}")` }, includeNested: false } });
      const n = Number(r.headers['x-total-count']);
      checked++;
      if (n === 0) {
        const { id: _id, ...row } = it;
        void _id;
        rows.push(Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as unknown as UnusedAccess);
      }
    } catch (e) {
      notes.push(`Holders could not be counted: ${reason(e)}.`);
      break;
    }
  }
  rows.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  return { rows, checked };
}

export async function catalogQuality(t: Transport, o: { onProgress?: (m: string) => void; max?: number; unused?: boolean; maxUnused?: number; sourceIds?: string[] } = {}): Promise<CatalogQuality> {
  const notes: string[] = [];
  const items: (CatalogIssue & { ownerId?: string; hasDescription: boolean })[] = [];
  const read = async (index: string, type: CatalogIssue['type']) => {
    o.onProgress?.(`Reading requestable ${type.toLowerCase()}s...`);
    try {
      for await (const d of pageSearch(t, [index], 'requestable:true', { includeNested: false, max: o.max ?? 200_000, fields: ['id', 'name', 'displayName', 'description', 'owner', 'source', 'requestable'] })) {
        if (d['requestable'] !== true) continue;
        // With sources chosen, only what belongs to them: roles have no source and are left out.
        if (o.sourceIds?.length && !o.sourceIds.includes(String(obj(d['source'])['id'] ?? ''))) continue;
        const owner = obj(d['owner']);
        items.push({
          type,
          name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']),
          source: str(obj(d['source'])['name']),
          owner: str(owner['name']),
          ownerId: str(owner['id']),
          hasDescription: !!str(d['description']),
          issues: [],
        });
      }
    } catch (e) {
      notes.push(`${type}s: ${reason(e)}.`);
    }
  };
  await read('entitlements', 'Entitlement');
  await read('accessprofiles', 'Access profile');
  await read('roles', 'Role');
  o.onProgress?.('Checking the owners...');
  let owners = new Map<string, Person>();
  try {
    owners = await peopleById(t, items.map((i) => i.ownerId ?? ''));
  } catch (e) {
    notes.push(`Owners: ${reason(e)}; whether they are still here is not checked.`);
  }
  for (const i of items) {
    if (!i.hasDescription) i.issues.push('No description');
    if (!i.ownerId && !i.owner) i.issues.push('No owner');
    else if (i.ownerId) {
      const p = owners.get(i.ownerId);
      if (p && p.status !== 'active') i.issues.push(p.status === 'left' ? 'Owner has left' : 'Owner no longer in ISC');
      if (p && p.status === 'left') i.owner = p.name;
    }
  }
  let unused = o.unused === false ? undefined : await nobodyHolds(t, notes, o.onProgress, o.maxUnused ?? 3000);
  if (unused && o.sourceIds?.length) {
    // Keep the unused items of the chosen sources: the ones whose source name is among the items read above.
    const names = new Set(items.map((i) => i.source).filter(Boolean));
    unused = { rows: unused.rows.filter((u) => u.source && names.has(u.source)), checked: unused.checked };
    notes.push('Sources were chosen, so roles are left out: a role belongs to no source.');
  }
  const bs = new Map<string, { source: string; items: number; complete: number; score: number }>();
  for (const i of items) {
    const k = i.type === 'Role' ? '(roles)' : i.source ?? '(no source)';
    const e = bs.get(k) ?? { source: k, items: 0, complete: 0, score: 0 };
    e.items++;
    if (!i.issues.length) e.complete++;
    bs.set(k, e);
  }
  const bySource = [...bs.values()].map((x) => ({ ...x, score: Math.round((x.complete * 100) / x.items) })).sort((a, b) => a.score - b.score || b.items - a.items);
  const complete = items.filter((i) => !i.issues.length).length;
  return {
    totals: {
      items: items.length,
      complete,
      noDescription: items.filter((i) => i.issues.includes('No description')).length,
      noOwner: items.filter((i) => i.issues.includes('No owner')).length,
      ownerLeft: items.filter((i) => i.issues.some((x) => x.startsWith('Owner '))).length,
      score: items.length ? Math.round((complete * 100) / items.length) : null,
      ...(unused ? { unused: unused.rows.length, unusedChecked: unused.checked } : {}),
    },
    bySource,
    ...(unused ? { unused: unused.rows } : {}),
    rows: items.filter((i) => i.issues.length).map(({ ownerId: _o, hasDescription: _h, ...x }) => x),
    notes,
  };
}

// ------------------------------------------------------------ people at or past their end date

export interface PeopleEndingSettings {
  /** Identity attribute that holds the end date. */
  endDateAttribute?: string;
  /** Search query that limits which identities are checked, e.g. attributes.employeeType:contractor. */
  query?: string;
}

export interface EndingPerson {
  person: string;
  email?: string;
  manager?: string;
  lifecycle?: string;
  endDate: string;
  daysLeft: number;
}

export interface PeopleEnding {
  attribute: string;
  days: number;
  endingSoon: EndingPerson[];
  pastEnd: EndingPerson[];
  checked: number;
  withDate: number;
  notes: string[];
}

export const ATTRIBUTE_NAME = /^[A-Za-z0-9_]{1,100}$/;

/** Active people whose end date is within N days, and active people whose end date has already passed. */
export async function peopleEnding(t: Transport, o: PeopleEndingSettings & { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<PeopleEnding> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const attribute = o.endDateAttribute && ATTRIBUTE_NAME.test(o.endDateAttribute) ? o.endDateAttribute : 'endDate';
  const base = (o.query ?? '').trim();
  const query = base && base !== '*' ? `(${base}) AND inactive:false` : 'inactive:false';
  const notes: string[] = [];
  const endingSoon: EndingPerson[] = [];
  const pastEnd: EndingPerson[] = [];
  let checked = 0;
  let withDate = 0;
  o.onProgress?.('Reading identities...');
  for await (const d of pageSearch(t, ['identities'], query, { includeNested: false, fields: [...PERSON_FIELDS] })) {
    if (d['inactive'] === true) continue;
    const p = personOf(d);
    if (p.status !== 'active') continue;
    checked++;
    const v = obj(d['attributes'])[attribute];
    const when = parseLoginDate(v);
    if (!when) continue;
    withDate++;
    const left = daysUntil(when, now);
    const row = { person: p.name, email: p.email, manager: p.manager, lifecycle: p.lifecycle, endDate: when.toISOString(), daysLeft: left };
    if (left < 0) pastEnd.push(row);
    else if (left <= days) endingSoon.push(row);
    if (checked % 5000 === 0) o.onProgress?.(`Reading identities... ${checked.toLocaleString('en-US')} checked`);
  }
  if (checked && !withDate) notes.push(`No active identity has a date in the attribute "${attribute}". Set the attribute that holds the end date in the settings above.`);
  endingSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  pastEnd.sort((a, b) => a.daysLeft - b.daysLeft);
  return { attribute, days, endingSoon, pastEnd, checked, withDate, notes };
}

// ------------------------------------------------------------ identity count and forecast

export interface CountPoint {
  date: string;
  total: number;
  active: number;
}

export interface IdentityGrowth {
  total: number | null;
  active: number | null;
  monthly: { month: string; added: number | null }[];
  /** Net change per month from counts kept on this computer, when they span at least four weeks. */
  netPerMonth: number | null;
  /** New identities per month, average of the last three full months (people who left are not subtracted). */
  addedPerMonth: number | null;
  basis: 'all' | 'active';
  licensed?: number;
  /** Months until the licensed number is reached at the current pace (null: not growing, or no licensed number). */
  monthsToLicensed: number | null;
  forecastFrom: 'kept counts' | 'new identities' | null;
  notes: string[];
}

async function searchCount(t: Transport, query: string): Promise<number | null> {
  const res = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query }, includeNested: false } });
  const n = Number(res.headers['x-total-count']);
  return Number.isFinite(n) ? n : null;
}

/** Today's identity counts, for keeping a history (two small requests). */
export async function countIdentities(t: Transport, now = new Date()): Promise<CountPoint | null> {
  const total = await searchCount(t, '*');
  const active = await searchCount(t, 'inactive:false');
  return total === null || active === null ? null : { date: now.toISOString().slice(0, 10), total, active };
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Current identity counts, new identities per month for a year, and when a licensed number is reached. */
export async function identityGrowth(t: Transport, o: { now?: Date; history?: CountPoint[]; licensed?: number; basis?: 'all' | 'active'; onProgress?: (m: string) => void } = {}): Promise<IdentityGrowth> {
  const now = o.now ?? new Date();
  const basis = o.basis ?? 'all';
  const notes: string[] = [];
  o.onProgress?.('Counting identities...');
  const total = await searchCount(t, '*');
  const active = await searchCount(t, 'inactive:false');
  const monthly: IdentityGrowth['monthly'] = [];
  for (let i = 11; i >= 0; i--) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1));
    o.onProgress?.(`Counting new identities in ${from.toISOString().slice(0, 7)}...`);
    let added: number | null = null;
    try {
      added = await searchCount(t, `created:[${ymd(from)} TO ${ymd(to)}}`);
    } catch {
      /* shown as unknown */
    }
    monthly.push({ month: from.toISOString().slice(0, 7), added });
  }
  const full = monthly.slice(-4, -1).map((m) => m.added).filter((x): x is number => x !== null);
  const addedPerMonth = full.length ? Math.round(full.reduce((a, b) => a + b, 0) / full.length) : null;
  const hist = [...(o.history ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  let netPerMonth: number | null = null;
  if (hist.length >= 2) {
    const a = hist[0]!;
    const b = hist[hist.length - 1]!;
    const span = (Date.parse(b.date) - Date.parse(a.date)) / DAY;
    if (span >= 28) netPerMonth = Math.round((((basis === 'active' ? b.active : b.total) - (basis === 'active' ? a.active : a.total)) * 30.4) / span);
  }
  const current = basis === 'active' ? active : total;
  const pace = netPerMonth ?? addedPerMonth;
  const forecastFrom: IdentityGrowth['forecastFrom'] = netPerMonth !== null ? 'kept counts' : addedPerMonth !== null ? 'new identities' : null;
  let monthsToLicensed: number | null = null;
  if (o.licensed && current !== null && pace && pace > 0) monthsToLicensed = Math.max(0, Math.round(((o.licensed - current) / pace) * 10) / 10);
  if (forecastFrom === 'new identities') notes.push('The pace counts new identities only; identities who left are not subtracted until IdentityScope has kept counts for four weeks. Run this page or the instant check now and then.');
  notes.push('Check your SailPoint contract for which identities count toward your license.');
  return { total, active, monthly, netPerMonth, addedPerMonth, basis, licensed: o.licensed, monthsToLicensed, forecastFrom, notes };
}
