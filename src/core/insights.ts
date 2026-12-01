/**
 * Insights that help customers save money and pass audits. All read-only:
 *
 * - License reclaim: accounts held by people who left, and accounts nobody
 *   signed in with for a long time, with an estimated monthly cost.
 * - Separation of duties: people who hold both sides of a risky combination.
 * - Access request insights: how fast requests are approved and by whom.
 * - Role mining: access most people in a group share, as candidate roles.
 */
import { pageList, pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);
const DAY = 86_400_000;
const lower = (s: string) => s.toLowerCase();

// ------------------------------------------------------------ sign-in dates

/**
 * Reads a "last sign-in" value the way applications store it: ISO dates,
 * Active Directory FILETIME (lastLogonTimestamp), LDAP generalized time
 * (20261120120000.0Z), or Unix seconds or milliseconds. "Never" values
 * (0, the AD maximum) give null.
 */
export function parseLoginDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(Array.isArray(v) ? v[0] : v).trim();
  let d: Date | null = null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n === 0) return null;
    if (n > 1e16) d = new Date(n / 1e4 - 11_644_473_600_000);
    else if (n > 1e11) d = new Date(n);
    else if (n > 1e8) d = new Date(n * 1000);
    else {
      const g = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
      if (g) d = new Date(Date.UTC(+g[1]!, +g[2]! - 1, +g[3]!));
    }
  } else {
    const g = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z$/.exec(s);
    d = g ? new Date(Date.UTC(+g[1]!, +g[2]! - 1, +g[3]!, +g[4]!, +g[5]!, +g[6]!)) : new Date(s);
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  return y < 1990 || y > 2200 ? null : d;
}

function attrValue(attrs: Record<string, unknown>, name: string): unknown {
  if (name in attrs) return attrs[name];
  const k = Object.keys(attrs).find((x) => lower(x) === lower(name));
  return k === undefined ? undefined : attrs[k];
}

// ------------------------------------------------------------ license reclaim

export interface ReclaimSourceSetting {
  /** Estimated cost of one account per month, in the customer's currency. */
  cost?: number;
  /** Account attribute holding the last sign-in, for example lastLogonTimestamp. */
  lastLogin?: string;
}

export interface ReclaimSettings {
  /** Accounts without a sign-in for this many days are dormant. Default 90. */
  dormantDays?: number;
  /** Lifecycle states that mean the person has left. Default inactive, terminated. */
  leaverStates?: string[];
  /** Per source name. */
  sources?: Record<string, ReclaimSourceSetting>;
  currency?: string;
}

export interface ReclaimRow {
  source: string;
  account: string;
  person?: string;
  lifecycleState?: string;
  reason: 'Identity has left' | 'No sign-in for a long time' | 'Never signed in';
  lastLogin?: string;
  daysSince: number | null;
  privileged: boolean;
  monthlyCost: number | null;
}

export interface ReclaimSourceSummary {
  source: string;
  leaver: number;
  dormant: number;
  costPerAccount: number | null;
  monthly: number | null;
  yearly: number | null;
  lastLoginAttribute?: string;
}

export interface ReclaimOverview {
  rows: ReclaimRow[];
  sources: ReclaimSourceSummary[];
  totals: { accounts: number; leaver: number; dormant: number; monthly: number; yearly: number; priced: boolean };
  dormantDays: number;
  currency: string;
  notes: string[];
}

export async function reclaimOverview(t: Transport, s: ReclaimSettings = {}, o: { now?: Date; onProgress?: (m: string) => void } = {}): Promise<ReclaimOverview> {
  const now = o.now ?? new Date();
  const dormantDays = s.dormantDays ?? 90;
  const states = (s.leaverStates?.length ? s.leaverStates : ['inactive', 'terminated']).map(lower);
  const settingFor = (name: string) => s.sources?.[name] ?? Object.entries(s.sources ?? {}).find(([k]) => lower(k) === lower(name))?.[1] ?? {};
  const notes: string[] = [];
  const rows: ReclaimRow[] = [];
  const seen = new Set<string>();

  o.onProgress?.('Reading sources...');
  const sources = new Map<string, { name: string; authoritative: boolean }>();
  for await (const x of pageList(t, '/sources/v1', {})) sources.set(String(x['id']), { name: String(x['name'] ?? x['id']), authoritative: x['authoritative'] === true });
  const costOf = (name: string) => {
    const c = settingFor(name).cost;
    return typeof c === 'number' && c >= 0 ? c : null;
  };

  o.onProgress?.('Finding identities who left with enabled accounts...');
  const query = `inactive:true OR attributes.cloudLifecycleState:(${states.map((x) => `"${x.replace(/"/g, '')}"`).join(' OR ')})`;
  for await (const p of pageSearch(t, ['identities'], query, { includeNested: true, fields: ['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'manager', 'accounts'] })) {
    const lc = str(obj(p['attributes'])['cloudLifecycleState']);
    if (!(p['inactive'] === true || (lc && states.includes(lower(lc))))) continue;
    for (const a of arr(p['accounts']).map(obj)) {
      if (a['disabled'] === true) continue;
      const sid = str(obj(a['source'])['id']);
      const src = sid ? sources.get(sid) : undefined;
      const sname = src?.name ?? str(obj(a['source'])['name']) ?? '?';
      if (src?.authoritative) continue;
      const key = String(a['id'] ?? `${sname}|${a['name']}`);
      seen.add(key);
      rows.push({ source: sname, account: String(a['name'] ?? a['accountId'] ?? '?'), person: refName(p), lifecycleState: lc ?? (p['inactive'] === true ? 'inactive' : undefined), reason: 'Identity has left', daysSince: null, privileged: a['privileged'] === true, monthlyCost: costOf(sname) });
    }
  }

  const withLogin = [...sources.entries()].filter(([, x]) => str(settingFor(x.name).lastLogin));
  if (withLogin.length === 0) notes.push('No source has a sign-in date attribute set, so only accounts of identities who left are listed. Add one per source under Settings (for example lastLogonTimestamp for Active Directory).');
  for (const [id, src] of withLogin) {
    const attr = settingFor(src.name).lastLogin!;
    o.onProgress?.(`Reading ${src.name} accounts for sign-in dates...`);
    let found = 0;
    try {
      for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq "${id}"` }, { onWarning: (m) => notes.push(`${src.name}: ${m}`) })) {
        if (a['disabled'] === true) continue;
        const key = String(a['id'] ?? `${src.name}|${a['name']}`);
        if (seen.has(key)) continue;
        const attrs = obj(a['attributes']);
        const raw = attrValue(attrs, attr);
        if (raw !== undefined) found++;
        const last = parseLoginDate(raw);
        const created = str(a['created']) ? new Date(String(a['created'])) : null;
        let reason: ReclaimRow['reason'] | undefined;
        let daysSince: number | null = null;
        if (last) {
          daysSince = Math.floor((now.getTime() - last.getTime()) / DAY);
          if (daysSince >= dormantDays) reason = 'No sign-in for a long time';
        } else if (raw !== undefined && created && now.getTime() - created.getTime() >= dormantDays * DAY) {
          reason = 'Never signed in';
        }
        if (!reason) continue;
        seen.add(key);
        const person = refName(a['identity']) ?? str(a['identityName']);
        rows.push({ source: src.name, account: String(a['name'] ?? a['nativeIdentity'] ?? '?'), person, reason, lastLogin: last?.toISOString(), daysSince, privileged: a['privileged'] === true, monthlyCost: costOf(src.name) });
      }
      if (found === 0) notes.push(`${src.name}: no account has the attribute "${attr}". Check the name on the source's account schema.`);
    } catch (e) {
      notes.push(`${src.name}: could not read accounts (${(e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message}).`);
    }
  }

  const by = new Map<string, ReclaimSourceSummary>();
  for (const r of rows) {
    let x = by.get(r.source);
    if (!x) {
      const c = costOf(r.source);
      x = { source: r.source, leaver: 0, dormant: 0, costPerAccount: c, monthly: c === null ? null : 0, yearly: null, lastLoginAttribute: str(settingFor(r.source).lastLogin) };
      by.set(r.source, x);
    }
    if (r.reason === 'Identity has left') x.leaver++;
    else x.dormant++;
  }
  for (const x of by.values()) {
    if (x.costPerAccount !== null) {
      x.monthly = Math.round((x.leaver + x.dormant) * x.costPerAccount * 100) / 100;
      x.yearly = Math.round(x.monthly * 12 * 100) / 100;
    }
  }
  const list = [...by.values()].sort((a, b) => (b.monthly ?? -1) - (a.monthly ?? -1) || b.leaver + b.dormant - (a.leaver + a.dormant) || a.source.localeCompare(b.source));
  const monthly = Math.round(list.reduce((n, x) => n + (x.monthly ?? 0), 0) * 100) / 100;
  if (rows.length && !list.some((x) => x.costPerAccount !== null)) notes.push('Add a monthly cost per account for paid applications to see the possible savings.');
  rows.sort((a, b) => a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason) || (a.person ?? '').localeCompare(b.person ?? ''));
  return {
    rows,
    sources: list,
    totals: { accounts: rows.length, leaver: rows.filter((r) => r.reason === 'Identity has left').length, dormant: rows.filter((r) => r.reason !== 'Identity has left').length, monthly, yearly: Math.round(monthly * 12 * 100) / 100, priced: list.some((x) => x.costPerAccount !== null) },
    dormantDays,
    currency: s.currency ?? '',
    notes,
  };
}

// ------------------------------------------------------------ separation of duties

export interface SodRule {
  name: string;
  description?: string;
  /** Access names, optionally with the source: "SF Admin (Salesforce)". Roles and access profiles work too. */
  sideA: string[];
  sideB: string[];
}

export interface SodViolation {
  rule: string;
  personId: string;
  person: string;
  username?: string;
  email?: string;
  lifecycleState?: string;
  heldA: string[];
  heldB: string[];
}

export interface SodOverview {
  rules: { name: string; description?: string; violations: number }[];
  violations: SodViolation[];
  peopleChecked: number;
  notes: string[];
}

export function validateSodRules(v: unknown): { rules: SodRule[]; problems: string[] } {
  const problems: string[] = [];
  const rules: SodRule[] = [];
  if (!Array.isArray(v)) return { rules, problems: ['Rules must be a list'] };
  if (v.length > 100) problems.push('At most 100 rules');
  const names = new Set<string>();
  v.slice(0, 100).forEach((x, i) => {
    const r = obj(x);
    const name = str(r['name']);
    const side = (k: string) => arr(r[k]).map((y) => str(y)).filter((y): y is string => !!y).slice(0, 200);
    const a = side('sideA');
    const b = side('sideB');
    const label = name ?? `Rule ${i + 1}`;
    if (!name) problems.push(`${label}: give the rule a name`);
    else if (names.has(lower(name))) problems.push(`${label}: the name is used twice`);
    if (!a.length || !b.length) problems.push(`${label}: both sides need at least one access item`);
    if (name) names.add(lower(name));
    rules.push({ name: label, description: str(r['description']), sideA: a, sideB: b });
  });
  return { rules, problems };
}

/** "SF Admin (Salesforce)" -> { name: 'sf admin', source: 'salesforce' } */
function parseItem(s: string): { name: string; source?: string } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(s.trim());
  return m ? { name: lower(m[1]!), source: lower(m[2]!.trim()) } : { name: lower(s.trim()) };
}

export async function sodOverview(t: Transport, rules: SodRule[], o: { onProgress?: (m: string) => void } = {}): Promise<SodOverview> {
  const parsed = rules.map((r) => ({ r, a: r.sideA.map(parseItem), b: r.sideB.map(parseItem) }));
  const violations: SodViolation[] = [];
  const count = new Map<string, number>();
  let people = 0;
  o.onProgress?.('Reading everyone’s access...');
  for await (const p of pageSearch(t, ['identities'], '*', { includeNested: true, fields: ['id', 'name', 'displayName', 'email', 'inactive', 'attributes', 'manager', 'access'] })) {
    people++;
    if (people % 5000 === 0) o.onProgress?.(`Checked ${people.toLocaleString('en-US')} identities...`);
    const access = arr(p['access']).map(obj).map((x) => {
      const shown = str(x['displayName']) ?? str(x['name']) ?? '';
      const src = str(obj(x['source'])['name']);
      return { label: src ? `${shown} (${src})` : shown, name: lower(str(x['name']) ?? ''), display: lower(shown), source: lower(src ?? '') };
    });
    if (!access.length) continue;
    const held = (items: { name: string; source?: string }[]) => {
      const out = new Set<string>();
      for (const it of items) for (const a of access) if ((a.name === it.name || a.display === it.name) && (!it.source || a.source === it.source)) out.add(a.label);
      return [...out];
    };
    for (const { r, a, b } of parsed) {
      const ha = held(a);
      if (!ha.length) continue;
      const hb = held(b);
      if (!hb.length) continue;
      count.set(r.name, (count.get(r.name) ?? 0) + 1);
      violations.push({ rule: r.name, personId: String(p['id']), person: refName(p) ?? String(p['name'] ?? p['id']), username: str(p['name']), email: str(p['email']), lifecycleState: str(obj(p['attributes'])['cloudLifecycleState']), heldA: ha, heldB: hb });
    }
  }
  violations.sort((x, y) => x.rule.localeCompare(y.rule) || x.person.localeCompare(y.person));
  const notes: string[] = [];
  if (!rules.length) notes.push('No rules yet. Add a rule with the two kinds of access one identity should not hold together.');
  return { rules: rules.map((r) => ({ name: r.name, description: r.description, violations: count.get(r.name) ?? 0 })), violations, peopleChecked: people, notes };
}

// ------------------------------------------------------------ access requests

export interface ApproverRow {
  name: string;
  decisions: number;
  approved: number;
  rejected: number;
  medianHours: number | null;
  pending: number;
  oldestPendingDays: number | null;
}

export interface RequestedItemRow {
  name: string;
  type: string;
  requests: number;
  completed: number;
  rejected: number;
  rejectRate: number | null;
}

export interface RequestInsights {
  days: number;
  totals: { requests: number; completed: number; rejected: number; cancelled: number; failed: number; open: number; medianHoursToApprove: number | null; medianHoursToComplete: number | null };
  approvers: ApproverRow[];
  items: RequestedItemRow[];
  weekly: { week: string; requests: number }[];
  notes: string[];
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  const v = s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  return Math.round(v * 10) / 10;
};

const FAILED = new Set(['ERROR', 'PROVISIONING_FAILED', 'NOT_ALL_ITEMS_PROVISIONED', 'TERMINATED']);
const OPEN = new Set(['EXECUTING', 'PROVISIONING_VERIFICATION_PENDING', 'PENDING']);

function weekOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

export async function requestInsights(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<RequestInsights> {
  const now = o.now ?? new Date();
  const days = o.days ?? 90;
  const since = now.getTime() - days * DAY;
  const notes: string[] = [];
  const totals = { requests: 0, completed: 0, rejected: 0, cancelled: 0, failed: 0, open: 0, medianHoursToApprove: null as number | null, medianHoursToComplete: null as number | null };
  const toApprove: number[] = [];
  const toComplete: number[] = [];
  const approvers = new Map<string, { row: ApproverRow; hours: number[] }>();
  const items = new Map<string, RequestedItemRow>();
  const weekly = new Map<string, number>();
  o.onProgress?.('Reading access requests...');
  for await (const r of pageList(t, '/access-request-status/v1', {}, { max: 50_000 })) {
    const created = str(r['created']) ? new Date(String(r['created'])) : null;
    if (!created || Number.isNaN(created.getTime()) || created.getTime() < since) continue;
    totals.requests++;
    weekly.set(weekOf(created), (weekly.get(weekOf(created)) ?? 0) + 1);
    const state = String(r['state'] ?? '').toUpperCase();
    const modified = str(r['modified']) ? new Date(String(r['modified'])) : null;
    const name = str(r['name']) ?? '?';
    const type = str(r['type']) ?? '';
    const ik = `${type}|${name}`;
    const item = items.get(ik) ?? { name, type, requests: 0, completed: 0, rejected: 0, rejectRate: null };
    item.requests++;
    if (state === 'REQUEST_COMPLETED') {
      totals.completed++;
      item.completed++;
      if (modified) toComplete.push((modified.getTime() - created.getTime()) / 3_600_000);
    } else if (state === 'REJECTED') {
      totals.rejected++;
      item.rejected++;
    } else if (state === 'CANCELLED') totals.cancelled++;
    else if (FAILED.has(state)) totals.failed++;
    else if (OPEN.has(state) || state === '') totals.open++;
    else totals.open++;
    items.set(ik, item);
    for (const a of arr(r['approvalDetails']).map(obj)) {
      const who = refName(a['currentOwner']) ?? refName(a['originalOwner']) ?? refName(a['reviewedBy']);
      if (!who) continue;
      const st = String(a['status'] ?? '').toUpperCase();
      const e = approvers.get(who) ?? { row: { name: who, decisions: 0, approved: 0, rejected: 0, medianHours: null, pending: 0, oldestPendingDays: null }, hours: [] };
      if (st === 'APPROVED' || st === 'REJECTED') {
        e.row.decisions++;
        if (st === 'APPROVED') e.row.approved++;
        else e.row.rejected++;
        const at = str(a['modified']) ? new Date(String(a['modified'])) : null;
        if (at && !Number.isNaN(at.getTime())) {
          const h = Math.max(0, (at.getTime() - created.getTime()) / 3_600_000);
          e.hours.push(h);
          if (st === 'APPROVED') toApprove.push(h);
        }
      } else if (st === 'PENDING') {
        e.row.pending++;
        const age = Math.floor((now.getTime() - created.getTime()) / DAY);
        e.row.oldestPendingDays = Math.max(e.row.oldestPendingDays ?? 0, age);
      }
      approvers.set(who, e);
    }
  }
  totals.medianHoursToApprove = median(toApprove);
  totals.medianHoursToComplete = median(toComplete);
  const approverRows = [...approvers.values()].map(({ row, hours }) => ({ ...row, medianHours: median(hours) })).sort((a, b) => b.pending - a.pending || (b.medianHours ?? 0) - (a.medianHours ?? 0) || a.name.localeCompare(b.name));
  const itemRows = [...items.values()].map((x) => ({ ...x, rejectRate: x.completed + x.rejected ? Math.round((x.rejected * 100) / (x.completed + x.rejected)) : null })).sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name));
  if (totals.requests === 0) notes.push(`No access requests in the last ${days} days, or this sign-in only sees its own requests (an admin sees everyone’s).`);
  return { days, totals, approvers: approverRows, items: itemRows, weekly: [...weekly.entries()].sort().map(([week, requests]) => ({ week, requests })), notes };
}

// ------------------------------------------------------------ role mining

export interface MinedItem {
  name: string;
  source?: string;
  holders: number;
  share: number;
  /** Already part of an existing role (directly or through an access profile). */
  covered: boolean;
}

export interface RoleCandidate {
  value: string;
  members: number;
  items: MinedItem[];
  newItems: number;
}

export interface RoleMining {
  attribute: string;
  minGroup: number;
  minShare: number;
  peopleChecked: number;
  groups: number;
  candidates: RoleCandidate[];
  notes: string[];
}

export async function roleMining(t: Transport, o: { attribute?: string; minGroup?: number; minShare?: number; onProgress?: (m: string) => void } = {}): Promise<RoleMining> {
  const attribute = o.attribute ?? 'department';
  const minGroup = o.minGroup ?? 5;
  const minShare = o.minShare ?? 80;
  const notes: string[] = [];
  const keyOf = (name: string, source?: string) => `${lower(name)}|${lower(source ?? '')}`;

  o.onProgress?.('Reading roles and access profiles...');
  const covered = new Set<string>();
  const coveredNames = new Set<string>();
  const cover = (e: Record<string, unknown>) => {
    const n = str(e['name']);
    if (!n) return;
    covered.add(keyOf(n, str(obj(e['source'])['name'])));
    coveredNames.add(lower(n));
  };
  const apEnts = new Map<string, Record<string, unknown>[]>();
  try {
    for await (const ap of pageSearch(t, ['accessprofiles'], '*', { includeNested: true })) apEnts.set(String(ap['id']), arr(ap['entitlements']).map(obj));
    for await (const r of pageSearch(t, ['roles'], '*', { includeNested: true })) {
      arr(r['entitlements']).map(obj).forEach(cover);
      for (const ap of arr(r['accessProfiles']).map(obj)) (apEnts.get(String(ap['id'])) ?? []).forEach(cover);
    }
  } catch (e) {
    notes.push(`Could not read roles (${(e as Error).message}); "already in a role" is not shown.`);
  }

  o.onProgress?.('Reading identities and their access...');
  const groups = new Map<string, { members: number; ents: Map<string, { name: string; source?: string; holders: number }> }>();
  let people = 0;
  for await (const p of pageSearch(t, ['identities'], 'inactive:false', { includeNested: true, fields: ['id', 'inactive', 'attributes', 'access'] })) {
    if (p['inactive'] === true) continue;
    const v = attrValue(obj(p['attributes']), attribute);
    const value = str(typeof v === 'string' ? v : undefined);
    people++;
    if (!value) continue;
    const g = groups.get(value) ?? { members: 0, ents: new Map() };
    g.members++;
    const mine = new Set<string>();
    for (const a of arr(p['access']).map(obj)) {
      if (String(a['type'] ?? '').toUpperCase() !== 'ENTITLEMENT') continue;
      const name = str(a['displayName']) ?? str(a['name']);
      if (!name) continue;
      const source = str(obj(a['source'])['name']);
      const k = keyOf(name, source);
      if (mine.has(k)) continue;
      mine.add(k);
      const e = g.ents.get(k) ?? { name, source, holders: 0 };
      e.holders++;
      g.ents.set(k, e);
    }
    groups.set(value, g);
  }
  const candidates: RoleCandidate[] = [];
  for (const [value, g] of groups) {
    if (g.members < minGroup) continue;
    const items = [...g.ents.entries()]
      .map(([k, e]) => ({ name: e.name, source: e.source, holders: e.holders, share: Math.round((e.holders * 100) / g.members), covered: covered.has(k) || (!e.source && coveredNames.has(lower(e.name))) || covered.has(keyOf(e.name)) }))
      .filter((x) => x.share >= minShare)
      .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
    if (!items.length) continue;
    candidates.push({ value, members: g.members, items, newItems: items.filter((x) => !x.covered).length });
  }
  candidates.sort((a, b) => b.newItems - a.newItems || b.members - a.members || a.value.localeCompare(b.value));
  if (groups.size === 0) notes.push(`Nobody has a value for "${attribute}". Pick another identity attribute.`);
  return { attribute, minGroup, minShare, peopleChecked: people, groups: groups.size, candidates, notes };
}
