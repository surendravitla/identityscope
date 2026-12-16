/**
 * Investigate: answers about one role, one access profile or one identity.
 * Read-only: search and list calls only. Nothing here changes the tenant.
 */
import { personTimeline } from './governance-trail.js';
import { personDetail, type PersonDetail } from './lookup.js';
import { accountIndexFor, describeCriteria, evaluateCriteria, getRole, sourceNameMap, type Criteria } from './roles.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import type { Cell } from './types.js';
import { plainReason } from './plain.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ID = /^[A-Za-z0-9-]{1,64}$/;
const quote = (x: string) => JSON.stringify(x);
const reason = plainReason;

async function searchCount(t: Transport, index: string, query: string): Promise<number | null> {
  const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query }, includeNested: false } });
  const n = Number(r.headers['x-total-count']);
  return r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
}

// ---------- Why is someone in, or not in, a role ----------

export interface RuleLine {
  depth: number;
  /** "All of these" / "Any of these" for a group, the comparison in words for a rule. */
  text: string;
  group: boolean;
  met: boolean;
  /** What the identity has for the attribute the rule looks at (identity rules only). */
  actual?: string;
}

export interface WhyInRole {
  role: { id: string; name: string; membershipType?: string; enabled?: boolean };
  identity: { id: string; name: string; lifecycle?: string };
  /** Whether ISC lists the role on the identity today. */
  hasRole: boolean;
  /** Whether the identity meets the membership criteria (null when the role has none). */
  meets: boolean | null;
  lines: RuleLine[];
  verdict: string;
  notes: string[];
}

function walk(c: Criteria, identity: Record<string, unknown>, accounts: Awaited<ReturnType<typeof accountIndexFor>>, names: Map<string, string>, depth: number, out: RuleLine[]): void {
  const met = evaluateCriteria(c, identity, accounts);
  const kids = c.children ?? [];
  if (kids.length && (c.operation === 'AND' || c.operation === 'OR')) {
    out.push({ depth, group: true, met, text: c.operation === 'AND' ? 'All of these must be true' : 'At least one of these must be true' });
    for (const k of kids) walk(k, identity, accounts, names, depth + 1, out);
    return;
  }
  let actual: string | undefined;
  if (c.key?.type === 'IDENTITY') {
    const prop = c.key.property.replace(/^attribute\./, '');
    const v = obj(identity['attributes'])[prop] ?? identity[prop];
    actual = v === undefined || v === null || v === '' ? 'empty' : String(v);
  }
  out.push({ depth, group: false, met, text: describeCriteria(c, names, false), actual });
}

export async function whyInRole(t: Transport, roleId: string, identityId: string, onProgress?: (m: string) => void): Promise<WhyInRole> {
  if (!ID.test(roleId) || !ID.test(identityId)) throw new Error('Pick a role and an identity.');
  const names = await sourceNameMap(t);
  const role = await getRole(t, roleId, names);
  onProgress?.('Reading the identity...');
  let identity: Record<string, unknown> | undefined;
  for await (const d of pageSearch(t, ['identities'], `id:${quote(identityId)}`, { includeNested: true, max: 1 })) identity = d;
  if (!identity) throw new Error('This identity was not found in ISC.');
  const hasRole = arr(identity['access']).some((a) => obj(a)['type'] === 'ROLE' && obj(a)['id'] === role.id);
  const who = { id: identityId, name: str(identity['displayName']) ?? str(identity['name']) ?? identityId, lifecycle: str(obj(identity['attributes'])['cloudLifecycleState']) };
  const notes: string[] = [];
  const lines: RuleLine[] = [];
  let meets: boolean | null = null;
  if (role.criteria) {
    onProgress?.('Checking each rule of the role...');
    const accounts = await accountIndexFor(t, [role.criteria], onProgress);
    walk(role.criteria, identity, accounts, names, 0, lines);
    meets = lines[0]?.met ?? null;
  }
  let verdict: string;
  if (role.membershipType === 'IDENTITY_LIST') verdict = hasRole ? `${who.name} is on the role's fixed list of identities.` : `The role has a fixed list of identities and ${who.name} is not on it.`;
  else if (meets === null) verdict = hasRole ? `${who.name} has the role, but not through membership rules: it was requested or assigned.` : `The role has no membership rules. It is given by request or assignment, and ${who.name} does not have it.`;
  else if (meets && hasRole) verdict = `${who.name} meets the rules and has the role.`;
  else if (meets && !hasRole) verdict = `${who.name} meets the rules but does not have the role yet. ISC adds it at the next identity refresh${role.enabled === false ? '; note that the role is switched off' : ''}.`;
  else if (!meets && hasRole) verdict = `${who.name} does not meet the rules but has the role. It was requested or assigned, or ISC has not refreshed the identity since something changed.`;
  else verdict = `${who.name} does not meet the rules, so ISC does not give the role.`;
  if (role.enabled === false) notes.push('This role is switched off in ISC.');
  return { role: { id: role.id, name: role.name, membershipType: role.membershipType, enabled: role.enabled }, identity: who, hasRole, meets, lines, verdict, notes };
}

// ---------- What depends on a role or an access profile ----------

export interface Dependency {
  what: string;
  count: number | null;
  detail: string;
  /** True when removing the object would visibly affect this. */
  serious: boolean;
  items: string[];
}

export interface WhatBreaks {
  kind: 'role' | 'accessProfile';
  id: string;
  name: string;
  owner?: string;
  dependencies: Dependency[];
  notes: string[];
}

export async function whatBreaks(t: Transport, kind: 'role' | 'accessProfile', id: string, onProgress?: (m: string) => void): Promise<WhatBreaks> {
  if (!ID.test(id)) throw new Error('Pick a role or an access profile.');
  const notes: string[] = [];
  const deps: Dependency[] = [];
  const tryStep = async (label: string, work: () => Promise<void>) => {
    onProgress?.(label);
    try {
      await work();
    } catch (e) {
      notes.push(`${label.replace(/\.+$/, '')}: could not be read (${reason(e)}).`);
    }
  };
  let name = id;
  let owner: string | undefined;
  let contained: { id: string; name: string }[] = [];
  let entitlementIds: string[] = [];
  if (kind === 'role') {
    const r = await getRole(t, id);
    name = r.name;
    owner = r.owner;
    contained = r.accessProfiles;
    entitlementIds = r.entitlements.map((e) => e.id);
    deps.push({ what: 'Access inside the role', count: r.accessProfiles.length + r.entitlements.length, detail: `${r.accessProfiles.length} access profiles and ${r.entitlements.length} entitlements are given through it`, serious: false, items: [...r.accessProfiles, ...r.entitlements].map((x) => x.name).slice(0, 50) });
  } else {
    for await (const d of pageSearch(t, ['accessprofiles'], `id:${quote(id)}`, { includeNested: true, max: 1 })) {
      name = str(d['name']) ?? id;
      owner = str(obj(d['owner'])['name']);
      const ents = arr(d['entitlements']).map(obj);
      entitlementIds = ents.map((e) => String(e['id']));
      deps.push({ what: 'Entitlements inside the access profile', count: ents.length, detail: `${ents.length} entitlements on ${str(obj(d['source'])['name']) ?? 'its source'} are given through it`, serious: false, items: ents.map((e) => str(e['name']) ?? String(e['id'])).slice(0, 50) });
    }
  }
  await tryStep('Counting the identities who have it...', async () => {
    const n = await searchCount(t, 'identities', `@access(id:${quote(id)})`);
    deps.push({ what: 'Identities who have it', count: n, detail: n ? `${n} identities lose this ${kind === 'role' ? 'role' : 'access profile'} and what it gives` : 'Nobody has it today', serious: (n ?? 0) > 0, items: [] });
  });
  if (kind === 'accessProfile') {
    await tryStep('Looking for roles that contain it...', async () => {
      const roles: string[] = [];
      // Access profiles are plain fields in the roles index: @accessProfiles(...) is rejected by ISC there.
      for await (const d of pageSearch(t, ['roles'], `accessProfiles.id:${quote(id)}`, { fields: ['id', 'name'], includeNested: false, max: 500 })) roles.push(str(d['name']) ?? String(d['id']));
      deps.push({ what: 'Roles that contain it', count: roles.length, detail: roles.length ? `${roles.length} roles give this access profile and would give less` : 'No role contains it', serious: roles.length > 0, items: roles.slice(0, 50) });
    });
    await tryStep('Looking for lifecycle states that grant it...', async () => {
      const hits: string[] = [];
      for await (const p of pageList(t, '/identity-profiles/v1', {})) {
        const pid = String(p['id']);
        if (!ID.test(pid)) continue;
        for await (const s of pageList(t, `/identity-profiles/v1/${pid}/lifecycle-states`, {})) {
          if (arr(s['accessProfileIds']).map(String).includes(id)) hits.push(`${str(s['name']) ?? String(s['technicalName'])} (${str(p['name']) ?? pid})`);
        }
      }
      deps.push({ what: 'Lifecycle states that grant it', count: hits.length, detail: hits.length ? `${hits.length} lifecycle states give this access profile automatically` : 'No lifecycle state grants it', serious: hits.length > 0, items: hits });
    });
  }
  await tryStep('Looking for separation-of-duties policies...', async () => {
    const ids = new Set([id, ...contained.map((c) => c.id), ...entitlementIds]);
    const hits: string[] = [];
    for await (const p of pageList(t, '/sod-policies/v1', {})) {
      const text = JSON.stringify([p['policyQuery'], p['conflictingAccessCriteria']]);
      if ([...ids].some((x) => text.includes(x)) || text.includes(JSON.stringify(name).slice(1, -1))) hits.push(str(p['name']) ?? String(p['id']));
    }
    deps.push({ what: 'Separation-of-duties policies', count: hits.length, detail: hits.length ? `${hits.length} policies mention it or the access inside it` : 'No policy mentions it', serious: hits.length > 0, items: hits });
  });
  await tryStep('Looking for access requests still waiting...', async () => {
    const open: string[] = [];
    for await (const r of pageList(t, '/access-request-status/v1', { 'request-state': 'EXECUTING' }, { max: 2000 })) {
      if (str(r['name']) === name) open.push(`${str(obj(r['requestedFor'])['name']) ?? 'someone'}, asked ${String(r['created'] ?? '').slice(0, 10)}`);
    }
    deps.push({ what: 'Access requests still waiting', count: open.length, detail: open.length ? `${open.length} requests for it are not finished` : 'No request for it is waiting', serious: open.length > 0, items: open.slice(0, 50) });
  });
  return { kind, id, name, owner, dependencies: deps, notes };
}

// ---------- Incident pack and leaver proof for one identity ----------

export interface IdentityPack {
  person: PersonDetail;
  title: string;
  columns: string[];
  rows: Cell[][];
  verdict?: { ok: boolean; text: string };
  notes: string[];
}

/** Everything known about one identity in one table, for a security team to keep with the incident. */
export async function incidentPack(t: Transport, id: string, now = new Date(), days = 90): Promise<IdentityPack> {
  const d = await personDetail(t, id, now, days);
  const rows: Cell[][] = [];
  const add = (section: string, item: string, detail: string | undefined, when?: string, status?: string) => rows.push([section, item, detail ?? null, when ?? null, status ?? null]);
  add('Identity', d.name, [d.username, d.email].filter(Boolean).join(' · '), d.created, d.inactive ? 'inactive' : 'active');
  add('Identity', 'Lifecycle state', d.lifecycleState ?? 'not set', d.modified);
  add('Identity', 'Manager', d.manager ?? 'none');
  add('Identity', 'Identity profile', [d.identityProfile, d.authoritativeSource].filter(Boolean).join(' · '));
  for (const f of d.flags) add('Finding', f.text, undefined, undefined, f.level);
  for (const a of d.accounts) add('Account', `${a.name} on ${a.source}`, [a.privileged ? 'privileged' : '', a.locked ? 'locked' : '', a.manuallyCorrelated ? 'linked by hand' : ''].filter(Boolean).join(', '), a.passwordLastSet, a.disabled ? 'disabled' : 'enabled');
  for (const a of d.access) add('Access', `${a.name}${a.source ? ` on ${a.source}` : ''}`, `${a.type}${a.privileged ? ', privileged' : ''}${a.direct ? '' : ', through a role or access profile'}`);
  for (const e of personTimeline(d)) add(e.kind, e.what, e.detail, e.when, e.status);
  return { person: d, title: `Incident pack: ${d.name}`, columns: ['Section', 'Item', 'Detail', 'When', 'Status'], rows, notes: [`Events, account changes and requests of the last ${days} days.`, ...d.notes] };
}

/** For one identity that left: what is closed, what is still open, and when each thing happened. */
export async function leaverProof(t: Transport, id: string, now = new Date(), days = 365): Promise<IdentityPack> {
  const d = await personDetail(t, id, now, days);
  const rows: Cell[][] = [];
  const timeline = personTimeline(d);
  const left = timeline.filter((e) => e.kind === 'Lifecycle').at(0);
  rows.push(['Identity', d.name, `Lifecycle state: ${d.lifecycleState ?? 'not set'}`, left?.when ?? d.modified ?? null, d.inactive ? 'inactive' : 'active']);
  const open = d.accounts.filter((a) => !a.disabled && a.source !== d.authoritativeSource);
  for (const a of d.accounts) {
    const own = a.source === d.authoritativeSource;
    const change = timeline.find((e) => e.kind === 'Account change' && /disable|delete/i.test(e.what) && e.what.includes(a.source));
    rows.push(['Account', `${a.name} on ${a.source}`, own ? 'The source the identity comes from' : a.privileged ? 'Privileged account' : null, a.disabled ? change?.when ?? null : null, a.disabled ? 'disabled' : own ? 'enabled (authoritative source)' : 'STILL ENABLED']);
  }
  for (const a of d.access) rows.push(['Access still held', `${a.name}${a.source ? ` on ${a.source}` : ''}`, `${a.type}${a.privileged ? ', privileged' : ''}`, null, 'held']);
  for (const e of timeline.filter((x) => x.kind === 'Account change' || x.kind === 'Lifecycle')) rows.push([e.kind, e.what, e.detail ?? null, e.when, e.status ?? null]);
  const isLeaver = d.inactive === true || /inactive|terminat|disabled|leaver/i.test(d.lifecycleState ?? '');
  const verdict = !isLeaver
    ? { ok: false, text: `${d.name} is still active in ISC (lifecycle state: ${d.lifecycleState ?? 'not set'}), so there is nothing to prove yet.` }
    : open.length
      ? { ok: false, text: `${open.length} account${open.length === 1 ? ' is' : 's are'} still enabled: ${open.map((a) => `${a.name} on ${a.source}`).join(', ')}.` }
      : { ok: true, text: `Every account outside the authoritative source is disabled or removed.${d.access.length ? ` ${d.access.length} access items are still listed on the identity.` : ''}` };
  return { person: d, title: `Leaver proof: ${d.name}`, columns: ['What', 'Item', 'Detail', 'When', 'Status'], rows, verdict, notes: [`Dates come from the events ISC still holds for the last ${days} days. An account with no date was changed before that, or outside ISC.`, ...d.notes] };
}
