/**
 * Access map: what one identity can reach and through what path, who can reach one entitlement,
 * and what gives access on one source. Read-only: search calls only.
 * The result is a small graph (boxes in columns, lines between them) that the screen draws.
 */
import { pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ID = /^[A-Za-z0-9-]{1,64}$/;
const quote = (x: string) => JSON.stringify(x);
const num = (n: number) => n.toLocaleString('en-US');

export type NodeKind = 'identity' | 'account' | 'role' | 'accessProfile' | 'entitlement' | 'source' | 'people';
export interface MapNode {
  id: string;
  kind: NodeKind;
  /** Column, left to right. */
  col: number;
  label: string;
  sub?: string;
  privileged?: boolean;
  /** The ISC ID, for a box that can itself be opened as a map. */
  ref?: string;
  /** How many identities, where that was counted. */
  count?: number | null;
}
export interface AccessMap {
  start: 'identity' | 'entitlement' | 'source';
  title: string;
  columns: string[];
  nodes: MapNode[];
  /** [from node id, to node id]. */
  edges: [string, string][];
  facts: string[];
  notes: string[];
}

async function count(t: Transport, index: string, query: string): Promise<number | null> {
  try {
    const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query }, includeNested: false } });
    const n = Number(r.headers['x-total-count']);
    return r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
async function byIds(t: Transport, index: string, ids: string[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const clean = [...new Set(ids)].filter((i) => ID.test(i));
  for (let i = 0; i < clean.length; i += 40) {
    for await (const d of pageSearch(t, [index], `id:(${clean.slice(i, i + 40).map(quote).join(' OR ')})`, { includeNested: true, max: 60 })) out.push(d);
  }
  return out;
}

/** What one identity can reach: accounts, roles, access profiles and entitlements, with the path to each. */
export async function identityMap(t: Transport, identityId: string, onProgress?: (m: string) => void): Promise<AccessMap> {
  if (!ID.test(identityId)) throw new Error('Pick an identity.');
  onProgress?.('Reading the identity...');
  let doc: Record<string, unknown> | undefined;
  for await (const d of pageSearch(t, ['identities'], `id:${quote(identityId)}`, { includeNested: true, max: 1 })) doc = d;
  if (!doc) throw new Error('This identity was not found in ISC.');
  const name = str(doc['displayName']) ?? str(doc['name']) ?? identityId;
  const access = arr(doc['access']).map(obj);
  const held = (type: string) => access.filter((a) => String(a['type']).toUpperCase() === type);
  const roles = held('ROLE');
  const aps = held('ACCESS_PROFILE');
  const ents = held('ENTITLEMENT');
  const nodes: MapNode[] = [];
  const edges: [string, string][] = [];
  const notes: string[] = [];
  const lifecycle = str(obj(doc['attributes'])['cloudLifecycleState']);
  nodes.push({ id: 'me', kind: 'identity', col: 0, label: name, sub: [str(obj(doc['attributes'])['department']), lifecycle].filter(Boolean).join(' · ') || undefined, ref: identityId });
  const accountOf = new Map<string, string>();
  for (const a of arr(doc['accounts']).map(obj)) {
    const src = obj(a['source']);
    const nid = `acc:${String(a['id'])}`;
    nodes.push({ id: nid, kind: 'account', col: 1, label: str(a['name']) ?? str(a['accountId']) ?? '?', sub: `${str(src['name']) ?? '?'} · ${a['disabled'] === true ? 'disabled' : 'enabled'}`, privileged: a['privileged'] === true });
    edges.push(['me', nid]);
    if (!accountOf.has(String(src['id']))) accountOf.set(String(src['id']), nid);
  }
  // Which access profile sits in which role, and which entitlement in which access profile.
  onProgress?.('Reading what is inside the roles and access profiles...');
  const apInRole = new Map<string, string[]>();
  const entVia = new Map<string, string[]>();
  for (const r of await byIds(t, 'roles', roles.map((r) => String(r['id'])))) {
    for (const ap of arr(r['accessProfiles']).map(obj)) (apInRole.get(String(ap['id'])) ?? apInRole.set(String(ap['id']), []).get(String(ap['id']))!).push(`role:${String(r['id'])}`);
    for (const e of arr(r['entitlements']).map(obj)) (entVia.get(String(e['id'])) ?? entVia.set(String(e['id']), []).get(String(e['id']))!).push(`role:${String(r['id'])}`);
  }
  for (const ap of await byIds(t, 'accessprofiles', aps.map((a) => String(a['id'])))) {
    for (const e of arr(ap['entitlements']).map(obj)) (entVia.get(String(e['id'])) ?? entVia.set(String(e['id']), []).get(String(e['id']))!).push(`ap:${String(ap['id'])}`);
  }
  for (const r of roles) {
    nodes.push({ id: `role:${String(r['id'])}`, kind: 'role', col: 2, label: str(r['displayName']) ?? str(r['name']) ?? '?', sub: 'Role', ref: String(r['id']) });
    edges.push(['me', `role:${String(r['id'])}`]);
  }
  for (const a of aps) {
    const nid = `ap:${String(a['id'])}`;
    const parents = apInRole.get(String(a['id'])) ?? [];
    nodes.push({ id: nid, kind: 'accessProfile', col: 3, label: str(a['displayName']) ?? str(a['name']) ?? '?', sub: `Access profile${str(obj(a['source'])['name']) ? ` · ${str(obj(a['source'])['name'])}` : ''}${parents.length ? '' : ' · not through a role'}`, ref: String(a['id']) });
    if (parents.length) for (const p of parents) edges.push([p, nid]);
    else edges.push(['me', nid]);
  }
  let direct = 0;
  for (const e of ents) {
    const nid = `ent:${String(e['id'])}`;
    const src = obj(e['source']);
    const parents = (entVia.get(String(e['id'])) ?? []).filter((p) => nodes.some((n) => n.id === p));
    nodes.push({ id: nid, kind: 'entitlement', col: 4, label: str(e['displayName']) ?? str(e['name']) ?? str(e['value']) ?? '?', sub: `${str(src['name']) ?? '?'}${parents.length ? '' : ' · direct'}`, privileged: e['privileged'] === true, ref: String(e['id']) });
    if (parents.length) for (const p of parents) edges.push([p, nid]);
    else {
      direct++;
      edges.push([accountOf.get(String(src['id'])) ?? 'me', nid]);
    }
  }
  const priv = nodes.filter((n) => n.kind === 'entitlement' && n.privileged).length;
  const facts = [`${num(roles.length)} roles`, `${num(aps.length)} access profiles`, `${num(ents.length)} entitlements`];
  if (priv) facts.push(`${num(priv)} privileged`);
  if (direct) facts.push(`${num(direct)} direct, not through a role or access profile`);
  if (doc['inactive'] === true) facts.push(`identity is inactive${lifecycle ? ` (${lifecycle})` : ''}`);
  notes.push('A direct entitlement was given on the account itself, by request, by a source rule or outside ISC; the map cannot tell which.');
  return { start: 'identity', title: name, columns: ['Identity', 'Accounts', 'Roles', 'Access profiles', 'Entitlements'], nodes, edges, facts, notes };
}

/** Who can reach one entitlement, and through which access profiles and roles. */
export async function entitlementMap(t: Transport, entitlementId: string, onProgress?: (m: string) => void, knownName?: string): Promise<AccessMap> {
  if (!ID.test(entitlementId)) throw new Error('Pick an entitlement.');
  onProgress?.('Reading the entitlement...');
  const nodes: MapNode[] = [];
  const edges: [string, string][] = [];
  const notes: string[] = [];
  let ent: Record<string, unknown> | undefined;
  for await (const d of pageSearch(t, ['entitlements'], `id:${quote(entitlementId)}`, { includeNested: false, max: 1 })) ent = d;
  if (!ent) {
    // Search can lag behind an aggregation: the map is still drawn from what points at the entitlement.
    ent = {};
    notes.push('ISC search holds no record of this entitlement itself, so its source and whether it is privileged are not shown.');
  }
  const name = str(ent['displayName']) ?? str(ent['name']) ?? str(ent['value']) ?? knownName ?? entitlementId;
  const holders = await count(t, 'identities', `@access(id:${quote(entitlementId)})`);
  nodes.push({ id: 'ent', kind: 'entitlement', col: 2, label: name, sub: str(obj(ent['source'])['name']) ?? undefined, privileged: ent['privileged'] === true, ref: entitlementId, count: holders });
  onProgress?.('Looking for access profiles and roles that give it...');
  const aps: Record<string, unknown>[] = [];
  for await (const d of pageSearch(t, ['accessprofiles'], `@entitlements(id:${quote(entitlementId)})`, { includeNested: false, fields: ['id', 'name', 'owner'], max: 200 })) aps.push(d);
  const roles = new Map<string, Record<string, unknown>>();
  const roleKids = new Map<string, string[]>();
  for await (const d of pageSearch(t, ['roles'], `@entitlements(id:${quote(entitlementId)})`, { includeNested: false, fields: ['id', 'name', 'owner'], max: 200 })) {
    roles.set(String(d['id']), d);
    roleKids.set(String(d['id']), ['ent']);
  }
  for (const ap of aps.slice(0, 60)) {
    for await (const d of pageSearch(t, ['roles'], `@accessProfiles(id:${quote(String(ap['id']))})`, { includeNested: false, fields: ['id', 'name', 'owner'], max: 100 })) {
      roles.set(String(d['id']), d);
      (roleKids.get(String(d['id'])) ?? roleKids.set(String(d['id']), []).get(String(d['id']))!).push(`ap:${String(ap['id'])}`);
    }
  }
  let counted = 0;
  const countFor = async (id: string) => (counted++ < 40 ? count(t, 'identities', `@access(id:${quote(id)})`) : undefined);
  onProgress?.('Counting the identities on each path...');
  for (const ap of aps) {
    const nid = `ap:${String(ap['id'])}`;
    nodes.push({ id: nid, kind: 'accessProfile', col: 1, label: str(ap['name']) ?? '?', sub: 'Access profile', ref: String(ap['id']), count: await countFor(String(ap['id'])) });
    edges.push([nid, 'ent']);
  }
  for (const [id, r] of roles) {
    const nid = `role:${id}`;
    nodes.push({ id: nid, kind: 'role', col: 0, label: str(r['name']) ?? '?', sub: 'Role', ref: id, count: await countFor(id) });
    for (const k of [...new Set(roleKids.get(id) ?? [])]) edges.push([nid, k]);
  }
  nodes.push({ id: 'who', kind: 'people', col: 3, label: holders === null ? 'Identities who have it' : `${num(holders)} ${holders === 1 ? 'identity has' : 'identities have'} it`, sub: 'through any path, or directly', count: holders });
  edges.push(['ent', 'who']);
  if (counted > 40) notes.push('Identities were counted for the first 40 roles and access profiles.');
  notes.push('The number on a role or access profile is how many identities hold it. Identities who hold the entitlement directly are part of the total only.');
  const facts = [`${num(aps.length)} access profiles give it`, `${num(roles.size)} roles give it`];
  if (ent['privileged'] === true) facts.push('privileged');
  if (ent['requestable'] === true) facts.push('can be requested directly');
  return { start: 'entitlement', title: name, columns: ['Roles', 'Access profiles', 'Entitlement', 'Who has it'], nodes, edges, facts, notes };
}

/** What gives access on one source: its access profiles and the roles that contain them. */
export async function sourceMap(t: Transport, sourceId: string, onProgress?: (m: string) => void): Promise<AccessMap> {
  if (!ID.test(sourceId)) throw new Error('Pick a source.');
  onProgress?.('Reading the access profiles of the source...');
  const nodes: MapNode[] = [];
  const edges: [string, string][] = [];
  const notes: string[] = [];
  const aps: Record<string, unknown>[] = [];
  let sourceName = sourceId;
  for await (const d of pageSearch(t, ['accessprofiles'], `source.id:${quote(sourceId)}`, { includeNested: false, fields: ['id', 'name', 'source', 'entitlementCount'], max: 300 })) {
    aps.push(d);
    sourceName = str(obj(d['source'])['name']) ?? sourceName;
  }
  const people = await count(t, 'identities', `@accounts(source.id:${quote(sourceId)})`);
  const ents = await count(t, 'entitlements', `source.id:${quote(sourceId)}`);
  const priv = await count(t, 'entitlements', `source.id:${quote(sourceId)} AND privileged:true`);
  nodes.push({ id: 'src', kind: 'source', col: 2, label: sourceName, sub: `${ents === null ? '?' : num(ents)} entitlements${priv ? `, ${num(priv)} privileged` : ''}`, privileged: (priv ?? 0) > 0, ref: sourceId });
  nodes.push({ id: 'who', kind: 'people', col: 3, label: people === null ? 'Identities with an account' : `${num(people)} identities have an account`, count: people });
  edges.push(['src', 'who']);
  onProgress?.('Looking for the roles that contain them...');
  const roles = new Map<string, string>();
  let counted = 0;
  for (const ap of aps.slice(0, 80)) {
    const nid = `ap:${String(ap['id'])}`;
    nodes.push({ id: nid, kind: 'accessProfile', col: 1, label: str(ap['name']) ?? '?', sub: `Access profile${ap['entitlementCount'] === undefined ? '' : ` · ${num(Number(ap['entitlementCount']) || 0)} entitlements`}`, ref: String(ap['id']), count: counted++ < 30 ? await count(t, 'identities', `@access(id:${quote(String(ap['id']))})`) : undefined });
    edges.push([nid, 'src']);
    for await (const d of pageSearch(t, ['roles'], `@accessProfiles(id:${quote(String(ap['id']))})`, { includeNested: false, fields: ['id', 'name'], max: 50 })) {
      roles.set(String(d['id']), str(d['name']) ?? '?');
      edges.push([`role:${String(d['id'])}`, nid]);
    }
  }
  for (const [id, n] of roles) nodes.push({ id: `role:${id}`, kind: 'role', col: 0, label: n, sub: 'Role', ref: id });
  if (aps.length > 80) notes.push(`The first 80 of ${num(aps.length)} access profiles are drawn.`);
  if (!aps.length) notes.push('No access profile gives access on this source: access there is direct or requested as entitlements.');
  return { start: 'source', title: sourceName, columns: ['Roles', 'Access profiles', 'Source', 'Who has an account'], nodes, edges, facts: [`${num(aps.length)} access profiles`, `${num(roles.size)} roles`], notes };
}

/** Entitlements whose name matches, for the box where one is chosen. */
export async function findEntitlements(t: Transport, text: string): Promise<{ id: string; name: string; source?: string; privileged: boolean }[]> {
  const safe = text.replace(/[\\"*?:()[\]{}]/g, ' ').trim();
  if (safe.length < 2) return [];
  const out: { id: string; name: string; source?: string; privileged: boolean }[] = [];
  const words = safe.split(/\s+/).map((w) => `*${w.toLowerCase()}*`).join(' AND name:');
  for await (const d of pageSearch(t, ['entitlements'], `name:${quote(safe)} OR name:${words} OR displayName:${quote(safe)}`, { includeNested: false, fields: ['id', 'name', 'displayName', 'source', 'privileged'], max: 25 })) {
    out.push({ id: String(d['id']), name: str(d['displayName']) ?? str(d['name']) ?? String(d['id']), source: str(obj(d['source'])['name']), privileged: d['privileged'] === true });
  }
  return out;
}
