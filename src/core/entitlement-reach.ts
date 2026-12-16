/**
 * Who has an entitlement, and through which role.
 *
 * ISC records whether an entitlement was assigned directly. It does not record which role
 * delivered it. A role is named here when the identity holds that role and the role contains
 * the entitlement, directly or through an access profile. Where no such role is held the row
 * says so. Read-only: everything comes from the search.
 */
import { pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const quoted = (v: string) => `"${v.replace(/[\\"]/g, '\\$&')}"`;
const LEFT = /inactive|terminat|leaver|disabled|deleted/i;

export interface EntitlementMatch {
  id: string;
  name: string;
  attribute: string;
  value: string;
}

/** Fewer letters than this and nothing is searched: a large source has tens of thousands of entitlements. */
export const MIN_LETTERS = 3;
const MAX_MATCHES = 20;

/** Entitlements of one source whose name or value contains the text. At most 20, with whether there were more. */
export async function findEntitlements(t: Transport, sourceId: string, text: string): Promise<{ matches: EntitlementMatch[]; more: boolean }> {
  const s = text.trim();
  if (!sourceId || s.length < MIN_LETTERS) return { matches: [], more: false };
  const safe = s.replace(/[\\"*?()[\]{}:^~!/+-]/g, ' ').trim();
  if (!safe) return { matches: [], more: false };
  const words = safe.split(/\s+/).map((w) => `*${w.toLowerCase()}*`);
  const part = (field: string) => `(${words.map((w) => `${field}:${w}`).join(' AND ')})`;
  const query = `source.id:${quoted(sourceId)} AND (${part('name')} OR ${part('displayName')} OR ${part('value')})`;
  const needle = s.toLowerCase().split(/\s+/);
  const out: EntitlementMatch[] = [];
  let more = false;
  for await (const d of pageSearch(t, ['entitlements'], query, { max: 500, includeNested: false, fields: ['id', 'name', 'displayName', 'attribute', 'value', 'source.id'] })) {
    // The source is checked again here: a search on a source can also return its namesakes.
    if (String(obj(d['source'])['id'] ?? sourceId) !== sourceId) continue;
    const name = str(d['displayName']) ?? str(d['name']) ?? String(d['id']);
    const hay = `${name} ${d['name'] ?? ''} ${d['value'] ?? ''}`.toLowerCase();
    if (!needle.every((n) => hay.includes(n))) continue;
    if (out.length >= MAX_MATCHES) {
      more = true;
      break;
    }
    out.push({ id: String(d['id']), name, attribute: str(d['attribute']) ?? '', value: str(d['value']) ?? '' });
  }
  const first = needle[0] ?? '';
  out.sort((a, b) => Number(!a.name.toLowerCase().startsWith(first)) - Number(!b.name.toLowerCase().startsWith(first)) || a.name.localeCompare(b.name));
  return { matches: out, more };
}

export interface RoleUse {
  role: string;
  /** "directly in the role" or "through access profile X". */
  how: string;
  owner: string;
  enabled: boolean;
  /** Identities that hold this role and the entitlement. */
  holders: number;
}

export interface ProfileUse {
  accessProfile: string;
  /** Roles that contain this access profile. Empty when it is in no role. */
  roles: string[];
  /** Identities that hold this access profile and the entitlement. */
  holders: number;
}

export type ReachKind = 'role' | 'roles' | 'direct' | 'profile' | 'unknown';

export interface ReachRow {
  id: string;
  identity: string;
  email: string;
  lifecycle: string;
  left: boolean;
  account: string;
  through: string[];
  kind: ReachKind;
  findings: string[];
}

export interface EntitlementReach {
  entitlement: string;
  source: string;
  attribute: string;
  roles: RoleUse[];
  /** Access profiles that contain the entitlement, whether or not a role contains them. */
  profiles: ProfileUse[];
  rows: ReachRow[];
  totals: { roles: number; holders: number; oneRole: number; severalRoles: number; direct: number; noRole: number };
  notes: string[];
}

const IDS_PER_SEARCH = 50;
export const MAX_HOLDERS = 50_000;

export async function entitlementReach(t: Transport, o: { entitlementId: string; maxHolders?: number; onProgress?: (m: string) => void }): Promise<EntitlementReach> {
  const id = o.entitlementId;
  const notes: string[] = [];
  const byId = `@entitlements(id:${quoted(id)})`;

  o.onProgress?.('Reading the entitlement...');
  let ent: Record<string, unknown> | undefined;
  for await (const d of pageSearch(t, ['entitlements'], `id:${quoted(id)}`, { max: 5, includeNested: false, fields: ['id', 'name', 'displayName', 'attribute', 'value', 'source'] })) {
    if (String(d['id']) === id) ent = d;
  }
  if (!ent) throw Object.assign(new Error('This entitlement was not found. It may have been removed, or the search is not up to date yet.'), { status: 404 });
  const sourceId = str(obj(ent['source'])['id']) ?? '';

  o.onProgress?.('Finding the access profiles and roles that contain it...');
  const profiles = new Map<string, string>();
  const profileRoles = new Map<string, Set<string>>();
  const profileHolders = new Map<string, number>();
  for await (const d of pageSearch(t, ['accessprofiles'], byId, { includeNested: false, fields: ['id', 'name'] })) {
    profiles.set(String(d['id']), str(d['name']) ?? String(d['id']));
  }
  interface Found { name: string; owner: string; enabled: boolean; direct: boolean; via: Set<string>; holders: number }
  const roles = new Map<string, Found>();
  const roleFields = ['id', 'name', 'enabled', 'owner'];
  const keep = (d: Record<string, unknown>): Found => {
    const k = String(d['id']);
    const f = roles.get(k) ?? { name: str(d['name']) ?? k, owner: str(obj(d['owner'])['displayName']) ?? str(obj(d['owner'])['name']) ?? '', enabled: d['enabled'] !== false, direct: false, via: new Set<string>(), holders: 0 };
    roles.set(k, f);
    return f;
  };
  for await (const d of pageSearch(t, ['roles'], byId, { includeNested: false, fields: roleFields })) keep(d).direct = true;
  // One search per access profile batch, so each role found is known to come through those profiles.
  const profileIds = [...profiles.keys()];
  for (let i = 0; i < profileIds.length; i += IDS_PER_SEARCH) {
    const chunk = profileIds.slice(i, i + IDS_PER_SEARCH);
    // In the roles index the access profiles are plain fields, not nested documents, so they are
    // matched as accessProfiles.id and not with @accessProfiles(...), which ISC rejects there.
    const q = `accessProfiles.id:(${chunk.map(quoted).join(' OR ')})`;
    for await (const d of pageSearch(t, ['roles'], q, { includeNested: true, fields: [...roleFields, 'accessProfiles.id'] })) {
      const inRole = arr(d['accessProfiles']).map((a) => String(obj(a)['id'] ?? ''));
      const named = chunk.filter((p) => inRole.includes(p));
      // A search on an ID can also return a near match. A role is kept when its own list names one
      // of the access profiles, or when the answer came without that list.
      if (inRole.length && !named.length) continue;
      const f = keep(d);
      for (const p of named.length ? named : chunk.length === 1 ? chunk : []) {
        f.via.add(profiles.get(p)!);
        profileRoles.set(p, (profileRoles.get(p) ?? new Set<string>()).add(f.name));
      }
    }
  }

  o.onProgress?.('Reading the identities that hold it...');
  const max = o.maxHolders ?? MAX_HOLDERS;
  const rows: ReachRow[] = [];
  const totals = { roles: roles.size, holders: 0, oneRole: 0, severalRoles: 0, direct: 0, noRole: 0 };
  let cut = false;
  const fields = ['id', 'name', 'displayName', 'email', 'inactive', 'attributes.cloudLifecycleState', 'access.id', 'access.type', 'access.standalone', 'accounts.name', 'accounts.source.id'];
  for await (const d of pageSearch(t, ['identities'], `@access(id:${quoted(id)})`, { includeNested: true, fields })) {
    if (rows.length >= max) {
      cut = true;
      break;
    }
    if (rows.length > 0 && rows.length % 2000 === 0) o.onProgress?.(`Reading the identities that hold it (${rows.length.toLocaleString('en-US')} so far)...`);
    const access = arr(d['access']).map(obj);
    const held = access.filter((a) => String(a['type'] ?? '').toUpperCase() === 'ROLE' && roles.has(String(a['id']))).map((a) => roles.get(String(a['id']))!);
    for (const r of held) r.holders++;
    for (const a of access) {
      const k = String(a['id']);
      if (String(a['type'] ?? '').toUpperCase() === 'ACCESS_PROFILE' && profiles.has(k)) profileHolders.set(k, (profileHolders.get(k) ?? 0) + 1);
    }
    const lifecycle = str(obj(d['attributes'])['cloudLifecycleState']) ?? '';
    const left = d['inactive'] === true || LEFT.test(lifecycle);
    const account = arr(d['accounts']).map(obj).filter((a) => String(obj(a['source'])['id'] ?? '') === sourceId).map((a) => str(a['name']) ?? '').filter(Boolean).join(', ');
    const base = { id: String(d['id']), identity: str(d['displayName']) ?? str(d['name']) ?? String(d['id']), email: str(d['email']) ?? '', lifecycle, left, account };
    // The state is shown as ISC has it. Whether a disabled identity has left is for the reader to say.
    const gone = left ? [lifecycle ? `Not active: ${lifecycle}` : 'Not active'] : [];
    totals.holders++;
    if (held.length > 1) {
      totals.severalRoles++;
      rows.push({ ...base, through: held.map((r) => r.name).sort((a, b) => a.localeCompare(b)), kind: 'roles', findings: [`${held.length} roles grant it`, ...gone] });
      continue;
    }
    if (held.length === 1) {
      totals.oneRole++;
      rows.push({ ...base, through: [held[0]!.name], kind: 'role', findings: gone });
      continue;
    }
    const own = access.find((a) => String(a['type'] ?? '').toUpperCase() === 'ENTITLEMENT' && String(a['id']) === id);
    if (own?.['standalone'] === true) {
      totals.direct++;
      rows.push({ ...base, through: ['Assigned directly'], kind: 'direct', findings: ['Not through any role', ...gone] });
      continue;
    }
    totals.noRole++;
    const viaProfile = access.filter((a) => String(a['type'] ?? '').toUpperCase() === 'ACCESS_PROFILE' && profiles.has(String(a['id']))).map((a) => profiles.get(String(a['id']))!);
    if (viaProfile.length) rows.push({ ...base, through: viaProfile.map((n) => `Access profile ${n}, held without a role`), kind: 'profile', findings: ['No role found for it', ...gone] });
    else rows.push({ ...base, through: [], kind: 'unknown', findings: ['No role found for it', ...gone] });
  }
  rows.sort((a, b) => a.identity.localeCompare(b.identity));
  if (cut) notes.push(`More than ${max.toLocaleString('en-US')} identities hold this entitlement. The first ${max.toLocaleString('en-US')} are shown, and the numbers count those only.`);

  const uses = [...roles.values()]
    .map((r): RoleUse => ({ role: r.name, how: r.direct ? 'directly in the role' : r.via.size ? `through access profile ${[...r.via].sort((a, b) => a.localeCompare(b)).join(', ')}` : 'through an access profile', owner: r.owner, enabled: r.enabled, holders: r.holders }))
    .sort((a, b) => b.holders - a.holders || a.role.localeCompare(b.role));
  notes.push('ISC records whether an entitlement was assigned directly. It does not record which role delivered it. A role is named when the identity holds that role and the role contains the entitlement. Where no such role is held, the page says so and does not guess.');
  if (totals.holders) notes.push('The search can be a few minutes behind ISC, so a change made a moment ago may not show yet.');
  return {
    entitlement: str(ent['displayName']) ?? str(ent['name']) ?? id,
    source: str(obj(ent['source'])['name']) ?? '',
    attribute: str(ent['attribute']) ?? '',
    roles: uses,
    profiles: [...profiles.entries()]
      .map(([k, name]): ProfileUse => ({ accessProfile: name, roles: [...(profileRoles.get(k) ?? [])].sort((a, b) => a.localeCompare(b)), holders: profileHolders.get(k) ?? 0 }))
      .sort((a, b) => a.accessProfile.localeCompare(b.accessProfile)),
    rows,
    totals,
    notes,
  };
}

export const REACH_COLUMNS = ['Identity', 'Email', 'Lifecycle state', 'Account', 'Through', 'What stands out'];
export const reachCells = (r: EntitlementReach): (string | null)[][] => r.rows.map((x) => [x.identity, x.email || null, x.lifecycle || null, x.account || null, x.through.join('; ') || null, x.findings.join('; ') || null]);
export const REACH_ROLE_COLUMNS = ['Role', 'How the role grants it', 'Role owner', 'State', 'Identities with this role and the entitlement'];
export const reachRoleCells = (r: EntitlementReach): (string | number | null)[][] => r.roles.map((x) => [x.role, x.how, x.owner || null, x.enabled ? 'enabled' : 'disabled', x.holders]);
export const REACH_PROFILE_COLUMNS = ['Access profile', 'Roles that contain it', 'Identities with this access profile and the entitlement'];
export const reachProfileCells = (r: EntitlementReach): (string | number | null)[][] => r.profiles.map((x) => [x.accessProfile, x.roles.join('; ') || 'in no role', x.holders]);
