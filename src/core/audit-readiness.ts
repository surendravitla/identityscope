/**
 * Audit readiness: questions auditors ask that ISC does not answer in one place.
 * - Access outliers: people with far more access than their peers.
 * - Review coverage: sources and privileged entitlements no certification
 *   reviewed in the period.
 * - Provisioning speed: how long account changes take per source, and access
 *   removals that are slow or still not done.
 * - Identity data quality: missing manager, email or attribute, and shared emails.
 * Read-only: search and list calls already on the allow-list.
 */
import { pageList, pageSearch, type Transport } from './transport.js';
import { plainReason } from './plain.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
export const ATTRIBUTE = /^[A-Za-z0-9_]{1,100}$/;
const reason = plainReason;
const nameOf = (d: Record<string, unknown>) => str(d['displayName']) ?? str(d['name']) ?? String(d['id']);
const isActive = (d: Record<string, unknown>) => d['inactive'] !== true && !LEFT.test(str(obj(d['attributes'])['cloudLifecycleState']) ?? '');

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

// ------------------------------------------------------------ access outliers

export interface Outlier {
  person: string;
  email?: string;
  group: string;
  access: number;
  entitlements: number | null;
  roles: number | null;
  groupMedian: number;
  times: number;
}

export interface AccessOutliers {
  groupBy: string;
  groups: { group: string; people: number; median: number; outliers: number }[];
  rows: Outlier[];
  checked: number;
  skippedSmallGroups: number;
  notes: string[];
}

/**
 * Active people whose access count is at least `factor` times their group's
 * median and at least `minExtra` items above it. Groups smaller than
 * `minGroup` are not compared (too few peers to say what is normal).
 */
export async function accessOutliers(t: Transport, o: { groupBy?: string; factor?: number; minExtra?: number; minGroup?: number; onProgress?: (m: string) => void } = {}): Promise<AccessOutliers> {
  const groupBy = o.groupBy && ATTRIBUTE.test(o.groupBy) ? o.groupBy : 'department';
  const factor = o.factor ?? 3;
  const minExtra = o.minExtra ?? 10;
  const minGroup = o.minGroup ?? 5;
  const notes: string[] = [];
  const people: { d: Record<string, unknown>; group: string; access: number }[] = [];
  let checked = 0;
  let noCount = 0;
  o.onProgress?.('Reading identities and their access counts...');
  for await (const d of pageSearch(t, ['identities'], 'inactive:false', { includeNested: false, fields: ['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'accessCount', 'entitlementCount', 'roleCount'] })) {
    if (!isActive(d)) continue;
    checked++;
    const access = Number(d['accessCount']);
    if (!Number.isFinite(access)) {
      noCount++;
      continue;
    }
    const g = obj(d['attributes'])[groupBy];
    people.push({ d, group: typeof g === 'string' && g.trim() ? g.trim() : '(none)', access });
    if (checked % 10_000 === 0) o.onProgress?.(`Reading identities... ${checked.toLocaleString('en-US')}`);
  }
  if (noCount) notes.push(noCount === 1 ? '1 identity has no access count in search and was left out.' : `${noCount.toLocaleString('en-US')} identities have no access count in search and were left out.`);
  const byGroup = new Map<string, typeof people>();
  for (const p of people) {
    const l = byGroup.get(p.group) ?? [];
    l.push(p);
    byGroup.set(p.group, l);
  }
  const rows: Outlier[] = [];
  const groups: AccessOutliers['groups'] = [];
  let skippedSmallGroups = 0;
  for (const [group, list] of byGroup) {
    if (group === '(none)' || list.length < minGroup) {
      skippedSmallGroups += list.length;
      continue;
    }
    const med = median(list.map((p) => p.access));
    let n = 0;
    for (const p of list) {
      if (p.access >= Math.max(1, med) * factor && p.access - med >= minExtra) {
        n++;
        rows.push({
          person: nameOf(p.d),
          email: str(p.d['email']),
          group,
          access: p.access,
          entitlements: Number.isFinite(Number(p.d['entitlementCount'])) ? Number(p.d['entitlementCount']) : null,
          roles: Number.isFinite(Number(p.d['roleCount'])) ? Number(p.d['roleCount']) : null,
          groupMedian: med,
          times: Math.round((p.access / Math.max(1, med)) * 10) / 10,
        });
      }
    }
    groups.push({ group, people: list.length, median: med, outliers: n });
  }
  if (checked && !groups.length) notes.push(`No group of at least ${minGroup} active identities shares a value in "${groupBy}". Choose another attribute to compare by.`);
  rows.sort((a, b) => b.times - a.times || b.access - a.access);
  groups.sort((a, b) => b.outliers - a.outliers || b.people - a.people);
  return { groupBy, groups, rows, checked, skippedSmallGroups, notes };
}

// ------------------------------------------------------------ certification coverage

export interface CoverageSource {
  source: string;
  reviewedItems: number;
  lastReviewed: string | null;
  campaigns: string[];
}

export interface ReviewCoverage {
  months: number;
  campaigns: number;
  reviewItems: number;
  sources: CoverageSource[];
  notReviewedSources: string[];
  privileged: { total: number; reviewed: number; notReviewed: { name: string; source?: string }[] };
  byAccessType: { type: string; items: number }[];
  truncated: boolean;
  notes: string[];
}

/** Which sources and privileged entitlements a certification reviewed in the last N months, and which none did. */
export async function reviewCoverage(t: Transport, o: { now?: Date; months?: number; maxItems?: number; onProgress?: (m: string) => void } = {}): Promise<ReviewCoverage> {
  const now = o.now ?? new Date();
  const months = o.months ?? 12;
  const cutoff = new Date(now.getTime() - months * 30.44 * DAY);
  const maxItems = o.maxItems ?? 500_000;
  const notes: string[] = [];
  const perSource = new Map<string, CoverageSource>();
  const reviewedEnt = new Set<string>();
  const reviewedEntName = new Set<string>();
  const types = new Map<string, number>();
  let campaigns = 0;
  let items = 0;
  let truncated = false;

  o.onProgress?.('Reading certification campaigns...');
  const chosen: Record<string, unknown>[] = [];
  for await (const c of pageList(t, '/campaigns/v1', {})) {
    const status = String(c['status'] ?? '').toUpperCase();
    if (!['ACTIVE', 'COMPLETED', 'COMPLETING'].includes(status)) continue;
    const when = Date.parse(String(c['created'] ?? c['deadline'] ?? ''));
    if (!Number.isFinite(when) || when < cutoff.getTime()) continue;
    chosen.push(c);
  }
  campaigns = chosen.length;
  outer: for (const [i, c] of chosen.entries()) {
    o.onProgress?.(`Reading reviews of campaign ${i + 1} of ${chosen.length}: ${String(c['name'] ?? '')}...`);
    const cname = String(c['name'] ?? c['id']);
    for await (const cert of pageList(t, '/certifications/v1', { filters: `campaign.id eq ${JSON.stringify(String(c['id']))}` })) {
      // Signed date when the review is finished; the campaign's start while it is still running.
      const when = str(cert['signed']) ?? str(c['created']) ?? null;
      for await (const it of pageList(t, `/certifications/v1/${encodeURIComponent(String(cert['id']))}/access-review-items`)) {
        items++;
        const as = obj(it['accessSummary']);
        const acc = obj(as['access']);
        const type = String(acc['type'] ?? 'UNKNOWN').toUpperCase();
        types.set(type, (types.get(type) ?? 0) + 1);
        const ent = obj(as['entitlement']);
        const ap = obj(as['accessProfile']);
        const src = str(ent['sourceName']) ?? str(obj(ent['source'])['name']) ?? str(obj(arr(ap['entitlements'])[0])['sourceName']);
        if (type === 'ENTITLEMENT') {
          const id = str(ent['id']) ?? str(acc['id']);
          if (id) reviewedEnt.add(id);
          const nm = str(ent['name']) ?? str(acc['name']);
          if (nm && src) reviewedEntName.add(`${src}\u0000${nm}`);
        }
        if (src) {
          const e = perSource.get(src) ?? { source: src, reviewedItems: 0, lastReviewed: null, campaigns: [] };
          e.reviewedItems++;
          if (when && (!e.lastReviewed || when > e.lastReviewed)) e.lastReviewed = when;
          if (!e.campaigns.includes(cname)) e.campaigns.push(cname);
          perSource.set(src, e);
        }
        if (items >= maxItems) {
          truncated = true;
          break outer;
        }
        if (items % 10_000 === 0) o.onProgress?.(`Reading reviews... ${items.toLocaleString('en-US')} items`);
      }
    }
  }
  if (truncated) notes.push(`Stopped after ${maxItems.toLocaleString('en-US')} review items; coverage may be higher than shown.`);

  o.onProgress?.('Reading sources...');
  const allSources: string[] = [];
  try {
    for await (const s of pageList(t, '/sources/v1', {})) allSources.push(String(s['name'] ?? s['id']));
  } catch (e) {
    notes.push(`Sources: ${reason(e)}.`);
  }
  const notReviewedSources = allSources.filter((s) => !perSource.has(s)).sort((a, b) => a.localeCompare(b));

  o.onProgress?.('Reading privileged entitlements...');
  const priv: { id: string; name: string; source?: string }[] = [];
  try {
    for await (const d of pageSearch(t, ['entitlements'], 'privileged:true', { includeNested: false, fields: ['id', 'name', 'displayName', 'source', 'privileged'] })) {
      if (d['privileged'] !== true) continue;
      priv.push({ id: String(d['id']), name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']), source: str(obj(d['source'])['name']) });
    }
  } catch (e) {
    notes.push(`Privileged entitlements: ${reason(e)}.`);
  }
  const isReviewed = (p: (typeof priv)[number]) => reviewedEnt.has(p.id) || (p.source ? reviewedEntName.has(`${p.source}\u0000${p.name}`) : false);
  const notReviewed = priv.filter((p) => !isReviewed(p)).map(({ name, source }) => ({ name, source }));
  if (!campaigns) notes.push(`No certification campaign was active or completed in the last ${months} months.`);
  return {
    months,
    campaigns,
    reviewItems: items,
    sources: [...perSource.values()].sort((a, b) => b.reviewedItems - a.reviewedItems),
    notReviewedSources,
    privileged: { total: priv.length, reviewed: priv.length - notReviewed.length, notReviewed: notReviewed.sort((a, b) => (a.source ?? '').localeCompare(b.source ?? '') || a.name.localeCompare(b.name)) },
    byAccessType: [...types.entries()].map(([type, n]) => ({ type, items: n })).sort((a, b) => b.items - a.items),
    truncated,
    notes,
  };
}

// ------------------------------------------------------------ provisioning speed

export type OpKind = 'Create' | 'Enable' | 'Disable' | 'Delete' | 'Modify';
const REMOVAL: OpKind[] = ['Disable', 'Delete'];

export function opKind(op: string | undefined): OpKind | undefined {
  const s = (op ?? '').toLowerCase();
  if (/creat/.test(s)) return 'Create';
  if (/disabl/.test(s)) return 'Disable';
  if (/delet|remov/.test(s)) return 'Delete';
  if (/enabl/.test(s)) return 'Enable';
  if (/modif|updat|add|change|entitlement/.test(s)) return 'Modify';
  return undefined;
}

export interface SpeedRow {
  source: string;
  op: OpKind;
  count: number;
  medianHours: number;
  p90Hours: number;
  maxHours: number;
  slower: number;
}

export interface SlowItem {
  person: string;
  source: string;
  op: OpKind;
  started: string;
  hours: number;
  state: 'done' | 'not done';
  status?: string;
}

export interface ProvisioningSpeed {
  days: number;
  removalLimitHours: number;
  otherLimitHours: number;
  rows: SpeedRow[];
  slow: SlowItem[];
  totals: { changes: number; removals: number; slowRemovals: number; openRemovals: number };
  notes: string[];
}

/**
 * Time from the start of each account change to its last update, per source
 * and kind of change, for the last N days. Removals (disable, delete) slower
 * than `removalLimitHours`, or not done after it, are listed one by one.
 */
export async function provisioningSpeed(t: Transport, o: { now?: Date; days?: number; removalLimitHours?: number; otherLimitHours?: number; max?: number; sourceNames?: string[]; onProgress?: (m: string) => void } = {}): Promise<ProvisioningSpeed> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const removalLimitHours = o.removalLimitHours ?? 24;
  const otherLimitHours = o.otherLimitHours ?? 72;
  const notes: string[] = [];
  const since = new Date(now.getTime() - days * DAY).toISOString().slice(0, 10);
  const durations = new Map<string, { source: string; op: OpKind; hours: number[] }>();
  const slow: SlowItem[] = [];
  let changes = 0;
  let removals = 0;
  let open = 0;
  let undated = 0;
  o.onProgress?.('Reading account activity...');
  let n = 0;
  for await (const a of pageSearch(t, ['accountactivities'], `created:>=${since}`, { includeNested: true, fields: ['created', 'modified', 'stage', 'status', 'action', 'sources', 'recipient', 'accountRequests'], max: o.max ?? 200_000 })) {
    n++;
    if (n % 10_000 === 0) o.onProgress?.(`Reading account activity... ${n.toLocaleString('en-US')}`);
    const created = Date.parse(String(a['created'] ?? ''));
    if (!Number.isFinite(created)) continue;
    const done = String(a['stage'] ?? '').toLowerCase() === 'completed';
    const modified = Date.parse(String(a['modified'] ?? ''));
    const reqs = arr(a['accountRequests']).map(obj);
    const parts: { op: OpKind; source: string; status?: string }[] = reqs.length
      ? reqs.flatMap((r) => {
          const op = opKind(str(r['op']));
          const source = str(obj(r['provisioningTarget'])['name']) ?? str(obj(r['source'])['name']) ?? str(a['sources']);
          return op && source ? [{ op, source, status: str(obj(r['result'])['status']) }] : [];
        })
      : (() => {
          const op = opKind(str(a['action']));
          const source = str(a['sources']);
          return op && source ? [{ op, source, status: str(a['status']) }] : [];
        })();
    for (const p of parts) {
      if (o.sourceNames?.length && !o.sourceNames.includes(p.source)) continue;
      changes++;
      const removal = REMOVAL.includes(p.op);
      if (removal) removals++;
      const limit = removal ? removalLimitHours : otherLimitHours;
      const person = str(obj(a['recipient'])['name']) ?? '?';
      if (done) {
        if (!Number.isFinite(modified)) {
          undated++;
          continue;
        }
        const hours = Math.max(0, (modified - created) / HOUR);
        const k = `${p.source}\u0000${p.op}`;
        const e = durations.get(k) ?? { source: p.source, op: p.op, hours: [] };
        e.hours.push(hours);
        durations.set(k, e);
        if (removal && hours > limit) slow.push({ person, source: p.source, op: p.op, started: new Date(created).toISOString(), hours: Math.round(hours * 10) / 10, state: 'done', status: p.status ?? str(a['status']) });
      } else {
        const hours = (now.getTime() - created) / HOUR;
        if (removal && hours > limit) {
          open++;
          slow.push({ person, source: p.source, op: p.op, started: new Date(created).toISOString(), hours: Math.round(hours * 10) / 10, state: 'not done', status: str(a['status']) ?? str(a['stage']) });
        }
      }
    }
  }
  if (undated) notes.push(`${undated.toLocaleString('en-US')} finished changes have no last-update time and are not timed.`);
  notes.push('Time is measured from when ISC started the change to its last update; for connectors that work in the background (tickets, queues) it includes their waiting time.');
  const rows: SpeedRow[] = [...durations.values()].map((d) => {
    const limit = REMOVAL.includes(d.op) ? removalLimitHours : otherLimitHours;
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return { source: d.source, op: d.op, count: d.hours.length, medianHours: r1(median(d.hours)), p90Hours: r1(percentile(d.hours, 90)), maxHours: r1(Math.max(...d.hours)), slower: d.hours.filter((h) => h > limit).length };
  });
  rows.sort((a, b) => b.p90Hours - a.p90Hours || a.source.localeCompare(b.source));
  slow.sort((a, b) => Number(b.state === 'not done') - Number(a.state === 'not done') || b.hours - a.hours);
  return { days, removalLimitHours, otherLimitHours, rows, slow, totals: { changes, removals, slowRemovals: slow.filter((s) => s.state === 'done').length, openRemovals: open }, notes };
}

// ------------------------------------------------------------ identity data quality

export interface DataIssue {
  person: string;
  email?: string;
  lifecycle?: string;
  issue: string;
}

export interface DataQuality {
  checked: number;
  attribute: string;
  totals: { noManager: number; noEmail: number; noAttribute: number; sharedEmail: number; peopleWithIssues: number };
  rows: DataIssue[];
  sharedEmails: { email: string; people: string[] }[];
  notes: string[];
}

/** Active people without a manager, email or a chosen attribute, and emails shared by several people. */
export async function identityDataQuality(t: Transport, o: { attribute?: string; onProgress?: (m: string) => void } = {}): Promise<DataQuality> {
  const attribute = o.attribute && ATTRIBUTE.test(o.attribute) ? o.attribute : 'department';
  const rows: DataIssue[] = [];
  const emails = new Map<string, string[]>();
  const totals = { noManager: 0, noEmail: 0, noAttribute: 0, sharedEmail: 0, peopleWithIssues: 0 };
  let checked = 0;
  o.onProgress?.('Reading identities...');
  for await (const d of pageSearch(t, ['identities'], 'inactive:false', { includeNested: false, fields: ['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'manager'] })) {
    if (!isActive(d)) continue;
    checked++;
    if (checked % 10_000 === 0) o.onProgress?.(`Reading identities... ${checked.toLocaleString('en-US')}`);
    const person = nameOf(d);
    const email = str(d['email']);
    const lifecycle = str(obj(d['attributes'])['cloudLifecycleState']);
    const issues: string[] = [];
    if (!str(obj(d['manager'])['id']) && !str(obj(d['manager'])['name'])) {
      issues.push('No manager');
      totals.noManager++;
    }
    if (!email) {
      issues.push('No email');
      totals.noEmail++;
    } else {
      const k = email.toLowerCase();
      emails.set(k, [...(emails.get(k) ?? []), person]);
    }
    const v = obj(d['attributes'])[attribute];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      issues.push(`No ${attribute}`);
      totals.noAttribute++;
    }
    for (const issue of issues) rows.push({ person, email, lifecycle, issue });
    if (issues.length) totals.peopleWithIssues++;
  }
  const sharedEmails = [...emails.entries()].filter(([, p]) => p.length > 1).map(([email, people]) => ({ email, people })).sort((a, b) => b.people.length - a.people.length);
  for (const s of sharedEmails) for (const p of s.people) rows.push({ person: p, email: s.email, issue: `Email shared with ${s.people.length - 1} other${s.people.length > 2 ? 's' : ''}` });
  totals.sharedEmail = sharedEmails.reduce((n, s) => n + s.people.length, 0);
  const notes = checked && totals.noAttribute === checked ? [`No active identity has the attribute "${attribute}". Choose the attribute you expect everyone to have.`] : [];
  return { checked, attribute, totals, rows, sharedEmails, notes };
}
