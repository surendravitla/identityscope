/**
 * Joiner, mover and leaver gaps that ISC does not flag by itself, and
 * admin-looking accounts linked to people. Read-only: one identity search with
 * nested accounts and access.
 */
import { parseLoginDate } from './insights.js';
import { pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(obj) : []);
export const LEAVER_STATE = /inactive|terminat|disabled|leaver|deleted/i;
export const ATTRIBUTE = /^[A-Za-z0-9_]{1,100}$/;
const ISC_SOURCE = 'IdentityNow';

export interface Person {
  id: string;
  name: string;
  /** The identity's username (target.name in audit events). */
  username?: string;
  email?: string;
  lifecycle?: string;
  left: boolean;
  profile: string;
  profileId?: string;
  created?: string;
  modified?: string;
  sourceId?: string;
  sourceName?: string;
  attributes: Record<string, unknown>;
  accounts: { id: string; name: string; sourceId?: string; source: string; disabled: boolean; privileged: boolean }[];
  access: { id: string; name: string; type: string; source?: string; privileged: boolean }[];
}

function person(d: Record<string, unknown>): Person {
  const attributes = obj(d['attributes']);
  const lifecycle = str(attributes['cloudLifecycleState']);
  return {
    id: String(d['id']),
    name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']),
    username: str(d['name']),
    email: str(d['email']),
    lifecycle,
    left: d['inactive'] === true || LEAVER_STATE.test(lifecycle ?? ''),
    profile: str(obj(d['identityProfile'])['name']) ?? '(no identity profile)',
    profileId: str(obj(d['identityProfile'])['id']),
    created: str(d['created']),
    modified: str(d['modified']),
    sourceId: str(obj(d['source'])['id']),
    sourceName: str(obj(d['source'])['name']),
    attributes,
    accounts: arr(d['accounts']).map((a) => ({
      id: String(a['id'] ?? ''),
      name: str(a['accountId']) ?? str(a['name']) ?? String(a['id'] ?? '?'),
      sourceId: str(obj(a['source'])['id']),
      source: str(obj(a['source'])['name']) ?? '?',
      disabled: a['disabled'] === true,
      privileged: a['privileged'] === true,
    })),
    access: arr(d['access']).map((a) => ({
      id: String(a['id'] ?? ''),
      name: str(a['displayName']) ?? str(a['name']) ?? String(a['id'] ?? '?'),
      type: String(a['type'] ?? 'ENTITLEMENT').toUpperCase(),
      source: str(obj(a['source'])['name']),
      privileged: a['privileged'] === true,
    })),
  };
}

/** Every identity with its accounts and access, read once. */
/**
 * Reads every person. On a large tenant this is the heaviest read in the tool, so ask only for
 * what is needed: `access: false` leaves out everyone's access list (by far the largest part),
 * `access: 'model'` keeps only roles and access profiles,
 * and `attributes` keeps only the named identity attributes.
 */
export async function readPeople(t: Transport, o: { query?: string; access?: boolean | 'model'; attributes?: string[]; onProgress?: (m: string) => void } = {}): Promise<Person[]> {
  const out: Person[] = [];
  const withAccess = o.access !== false;
  const what = withAccess ? 'people with their accounts and access' : 'people with their accounts';
  o.onProgress?.(`Reading ${what}...`);
  const attrFields = o.attributes ? ['attributes.cloudLifecycleState', ...o.attributes.map((a) => `attributes.${a}`)] : ['attributes'];
  for await (const d of pageSearch(t, ['identities'], o.query ?? '*', {
    includeNested: true,
    fields: ['id', 'name', 'displayName', 'email', 'inactive', ...attrFields, 'identityProfile', 'created', 'modified', 'source', 'accounts', ...(withAccess ? ['access'] : [])],
  })) {
    const p = person(d);
    if (!withAccess) p.access = [];
    // 'model': keep roles and access profiles, drop the (far more numerous) entitlements.
    else if (o.access === 'model') p.access = p.access.filter((a) => a.type === 'ROLE' || a.type === 'ACCESS_PROFILE');
    if (o.attributes) p.attributes = Object.fromEntries(['cloudLifecycleState', ...o.attributes].filter((k) => k in p.attributes).map((k) => [k, p.attributes[k]]));
    out.push(p);
    if (out.length % 5000 === 0) o.onProgress?.(`Reading ${what}... ${out.length.toLocaleString('en-US')}`);
  }
  return out;
}

// ------------------------------------------------------------ missed joiners

export interface MissedJoiner {
  id: string;
  person: string;
  email?: string;
  profile: string;
  lifecycle?: string;
  created?: string;
  reason: string;
  missing: string[];
}

export interface MissedJoiners {
  birthright: { profile: string; people: number; sources: { source: string; share: number }[] }[];
  rows: MissedJoiner[];
  checked: number;
  notes: string[];
}

export const PREHIRE = /pre-?hire|preboard|pending|future/i;

/**
 * A source is "birthright" for an identity profile when at least `share` of its
 * active people have an account there. Active people created more than
 * `graceDays` ago without that account are missed joiners. With a start-date
 * attribute, people whose start date has passed but who are still in a
 * pre-hire lifecycle state are listed too.
 */
export function missedJoiners(people: Person[], o: { now?: Date; share?: number; graceDays?: number; minProfile?: number; startDateAttribute?: string } = {}): MissedJoiners {
  const now = o.now ?? new Date();
  const share = o.share ?? 0.9;
  const grace = o.graceDays ?? 3;
  const minProfile = o.minProfile ?? 10;
  const startAttr = o.startDateAttribute && ATTRIBUTE.test(o.startDateAttribute) ? o.startDateAttribute : undefined;
  const notes: string[] = [];
  const active = people.filter((p) => !p.left);
  // Pre-hires are not expected to have their accounts yet; the start-date check below covers them.
  const joined = active.filter((p) => !PREHIRE.test(p.lifecycle ?? ''));
  const byProfile = new Map<string, Person[]>();
  for (const p of joined) byProfile.set(p.profile, [...(byProfile.get(p.profile) ?? []), p]);
  const birthright: MissedJoiners['birthright'] = [];
  const rows: MissedJoiner[] = [];
  for (const [profile, list] of byProfile) {
    if (list.length < minProfile) continue;
    const count = new Map<string, number>();
    for (const p of list) for (const s of new Set(p.accounts.filter((a) => a.source !== ISC_SOURCE).map((a) => a.source))) count.set(s, (count.get(s) ?? 0) + 1);
    const sources = [...count.entries()].map(([source, n]) => ({ source, share: n / list.length })).filter((x) => x.share >= share && x.share < 1 + 1e-9).sort((a, b) => b.share - a.share);
    birthright.push({ profile, people: list.length, sources: sources.map((s) => ({ source: s.source, share: Math.round(s.share * 1000) / 10 })) });
    for (const p of list) {
      const created = p.created ? Date.parse(p.created) : NaN;
      if (Number.isFinite(created) && now.getTime() - created < grace * DAY) continue;
      const has = new Set(p.accounts.map((a) => a.source));
      const missing = sources.map((s) => s.source).filter((s) => !has.has(s));
      if (missing.length) rows.push({ id: p.id, person: p.name, email: p.email, profile, lifecycle: p.lifecycle, created: p.created, reason: 'Missing birthright account', missing });
    }
  }
  if (startAttr) {
    let withDate = 0;
    for (const p of active) {
      const d = parseLoginDate(p.attributes[startAttr]);
      if (!d) continue;
      withDate++;
      if (d.getTime() + grace * DAY < now.getTime() && PREHIRE.test(p.lifecycle ?? '')) {
        rows.push({ id: p.id, person: p.name, email: p.email, profile: p.profile, lifecycle: p.lifecycle, created: p.created, reason: `Start date ${d.toISOString().slice(0, 10)} passed, still ${p.lifecycle}`, missing: [] });
      }
    }
    if (!withDate) notes.push(`No active identity has a date in the attribute "${startAttr}".`);
  }
  if (!birthright.length) notes.push(`No identity profile has at least ${minProfile} active people, so no birthright accounts could be worked out.`);
  else if (birthright.every((b) => !b.sources.length)) notes.push(`No source has an account for at least ${Math.round(share * 100)}% of an identity profile's people.`);
  rows.sort((a, b) => a.profile.localeCompare(b.profile) || a.person.localeCompare(b.person));
  return { birthright: birthright.sort((a, b) => b.people - a.people), rows, checked: active.length, notes };
}

// ------------------------------------------------------------ missed leavers

export interface LeaverGap {
  person: string;
  email?: string;
  lifecycle?: string;
  kind: 'HR account disabled, identity active' | 'Left, account still enabled' | 'Left, still holds a role or access profile';
  detail: string;
  source?: string;
  lastChanged?: string;
}

export interface MissedLeavers {
  rows: LeaverGap[];
  totals: { hrDisabled: number; enabledAccounts: number; roles: number; leavers: number };
  notes: string[];
}

/**
 * - Active identities whose account on their own authoritative (HR) source is disabled.
 * - Leavers with enabled accounts (other than on the HR source and ISC itself).
 * - Leavers still holding roles or access profiles.
 */
export function missedLeavers(people: Person[]): MissedLeavers {
  const rows: LeaverGap[] = [];
  let leavers = 0;
  let noHr = 0;
  for (const p of people) {
    const hr = p.accounts.filter((a) => (p.sourceId && a.sourceId === p.sourceId) || (!!p.sourceName && a.source === p.sourceName));
    if (!p.left) {
      if (!hr.length) noHr++;
      if (hr.length && hr.every((a) => a.disabled)) rows.push({ person: p.name, email: p.email, lifecycle: p.lifecycle, kind: 'HR account disabled, identity active', detail: `${hr[0]!.source} account ${hr[0]!.name} is disabled`, source: hr[0]!.source, lastChanged: p.modified });
      continue;
    }
    leavers++;
    for (const a of p.accounts) {
      if (a.disabled || a.source === ISC_SOURCE || hr.includes(a)) continue;
      rows.push({ person: p.name, email: p.email, lifecycle: p.lifecycle, kind: 'Left, account still enabled', detail: `${a.name}${a.privileged ? ' (privileged)' : ''}`, source: a.source, lastChanged: p.modified });
    }
    for (const x of p.access) {
      if (x.type !== 'ROLE' && x.type !== 'ACCESS_PROFILE') continue;
      rows.push({ person: p.name, email: p.email, lifecycle: p.lifecycle, kind: 'Left, still holds a role or access profile', detail: `${x.type === 'ROLE' ? 'Role' : 'Access profile'}: ${x.name}`, source: x.source, lastChanged: p.modified });
    }
  }
  const notes: string[] = [];
  if (noHr) notes.push(`${noHr.toLocaleString('en-US')} active ${noHr === 1 ? 'person has' : 'people have'} no account on their own authoritative source, so their HR status could not be compared.`);
  return {
    rows,
    totals: {
      hrDisabled: rows.filter((r) => r.kind === 'HR account disabled, identity active').length,
      enabledAccounts: rows.filter((r) => r.kind === 'Left, account still enabled').length,
      roles: rows.filter((r) => r.kind === 'Left, still holds a role or access profile').length,
      leavers,
    },
    notes,
  };
}

// ------------------------------------------------------------ mover leftovers

export interface UnusualAccess {
  person: string;
  email?: string;
  group: string;
  access: string;
  type: string;
  source?: string;
  holders: number;
  groupSize: number;
  privileged: boolean;
}

export interface MoverLeftovers {
  groupBy: string;
  rows: UnusualAccess[];
  people: number;
  groups: number;
  notes: string[];
}

/** Access that fewer than `maxShare` of a person's group holds (and at most `maxHolders` people in the group). */
export function moverLeftovers(people: Person[], o: { groupBy?: string; maxShare?: number; maxHolders?: number; minGroup?: number } = {}): MoverLeftovers {
  const groupBy = o.groupBy && ATTRIBUTE.test(o.groupBy) ? o.groupBy : 'department';
  const maxShare = o.maxShare ?? 0.05;
  const maxHolders = o.maxHolders ?? 3;
  const minGroup = o.minGroup ?? 10;
  const groups = new Map<string, Person[]>();
  for (const p of people) {
    if (p.left) continue;
    const g = p.attributes[groupBy];
    if (typeof g !== 'string' || !g.trim()) continue;
    groups.set(g.trim(), [...(groups.get(g.trim()) ?? []), p]);
  }
  const rows: UnusualAccess[] = [];
  let compared = 0;
  for (const [group, list] of groups) {
    if (list.length < minGroup) continue;
    compared++;
    const holders = new Map<string, number>();
    for (const p of list) for (const id of new Set(p.access.map((a) => a.id))) holders.set(id, (holders.get(id) ?? 0) + 1);
    for (const p of list) {
      for (const a of p.access) {
        if (a.source === ISC_SOURCE) continue; // ISC user levels are on the ISC admins page
        const n = holders.get(a.id) ?? 0;
        if (n <= maxHolders && n / list.length < maxShare) rows.push({ person: p.name, email: p.email, group, access: a.name, type: a.type.toLowerCase().replace(/_/g, ' '), source: a.source, holders: n, groupSize: list.length, privileged: a.privileged });
      }
    }
  }
  rows.sort((a, b) => Number(b.privileged) - Number(a.privileged) || a.holders - b.holders || a.person.localeCompare(b.person));
  const notes = compared ? [] : [`No group of at least ${minGroup} active people shares a value in "${groupBy}".`];
  return { groupBy, rows, people: people.filter((p) => !p.left).length, groups: compared, notes };
}

// ------------------------------------------------------------ admin and service accounts linked to people

export const DEFAULT_ACCOUNT_WORDS = ['admin', 'adm', 'svc', 'service', 'test', 'tst', 'sa', 'root', 'sys', 'shared', 'generic'];
export const WORD = /^[A-Za-z0-9]{1,20}$/;

export interface LinkedAdminAccount {
  person: string;
  email?: string;
  lifecycle?: string;
  left: boolean;
  account: string;
  source: string;
  word: string;
  privileged: boolean;
  disabled: boolean;
}

/** Accounts whose name contains one of the words as a separate part (adm.alice, svc_backup, alice-test), linked to a person. */
export function linkedAdminAccounts(people: Person[], o: { words?: string[] } = {}): { rows: LinkedAdminAccount[]; words: string[]; notes: string[] } {
  const words = (o.words?.filter((w) => WORD.test(w)) ?? DEFAULT_ACCOUNT_WORDS).map((w) => w.toLowerCase());
  const re = new RegExp(`(?:^|[^a-z])(${words.join('|')})(?:[^a-z]|$)`, 'i');
  const rows: LinkedAdminAccount[] = [];
  for (const p of people) {
    for (const a of p.accounts) {
      if (a.source === ISC_SOURCE) continue;
      const m = re.exec(a.name);
      if (!m) continue;
      rows.push({ person: p.name, email: p.email, lifecycle: p.lifecycle, left: p.left, account: a.name, source: a.source, word: m[1]!.toLowerCase(), privileged: a.privileged, disabled: a.disabled });
    }
  }
  rows.sort((a, b) => Number(b.left && !b.disabled) - Number(a.left && !a.disabled) || Number(b.privileged) - Number(a.privileged) || a.person.localeCompare(b.person));
  return { rows, words, notes: words.length ? [] : ['No words to look for.'] };
}
