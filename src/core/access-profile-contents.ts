/**
 * What is in every access profile: one row per access profile and entitlement, and the
 * entitlements that sit in more than one access profile. Read-only (GET and the search).
 */
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);

export interface ProfileRow {
  accessProfile: string;
  source: string;
  owner: string;
  enabled: boolean;
  /** Empty for an access profile without entitlements. */
  entitlement: string;
  /** Identities holding the access profile; null when it was not counted. */
  holders: number | null;
  findings: string[];
}
export interface OverlapRow {
  entitlement: string;
  source: string;
  profiles: string[];
}
export interface ProfileContents {
  rows: ProfileRow[];
  overlaps: OverlapRow[];
  totals: { accessProfiles: number; entitlements: number; shared: number; empty: number; nobody: number | null };
  notes: string[];
}

async function holdersOf(t: Transport, id: string): Promise<number | null> {
  try {
    const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query: `@access(id:"${id}")` }, includeNested: false } });
    const n = Number(r.headers['x-total-count']);
    return r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export async function accessProfileContents(t: Transport, o: { sourceIds?: string[]; countHolders?: boolean; maxCounted?: number; onProgress?: (m: string) => void } = {}): Promise<ProfileContents> {
  const notes: string[] = [];
  const only = new Set(o.sourceIds ?? []);
  o.onProgress?.('Reading access profiles...');
  const aps: { id: string; name: string; source: string; owner: string; enabled: boolean; ents: { id: string; name: string }[] }[] = [];
  for await (const ap of pageList(t, '/access-profiles/v1', {}, { max: 100_000 })) {
    const src = obj(ap['source']);
    if (only.size && !only.has(String(src['id'] ?? ''))) continue;
    aps.push({
      id: String(ap['id']),
      name: String(ap['name'] ?? ap['id']),
      source: refName(src) ?? '',
      owner: refName(ap['owner']) ?? '',
      enabled: ap['enabled'] !== false,
      ents: arr(ap['entitlements']).map(obj).map((e) => ({ id: String(e['id'] ?? e['name']), name: String(e['name'] ?? e['id']) })),
    });
  }

  // An entitlement belongs to one source, so its ID is enough to recognise it in another access profile.
  const where = new Map<string, { name: string; source: string; profiles: string[] }>();
  for (const ap of aps)
    for (const e of ap.ents) {
      const w = where.get(e.id) ?? { name: e.name, source: ap.source, profiles: [] };
      if (!w.profiles.includes(ap.name)) w.profiles.push(ap.name);
      where.set(e.id, w);
    }

  const holders = new Map<string, number | null>();
  const max = o.maxCounted ?? 2000;
  if (o.countHolders !== false) {
    const list = aps.slice(0, max);
    for (const [i, ap] of list.entries()) {
      if (i % 25 === 0) o.onProgress?.(`Counting who holds each access profile (${i + 1} of ${list.length})...`);
      holders.set(ap.id, await holdersOf(t, ap.id));
    }
    if (aps.length > max) notes.push(`${aps.length} access profiles; the identities holding each were counted for the first ${max}.`);
    if (list.length && [...holders.values()].every((n) => n === null)) notes.push('The identities holding each access profile could not be counted with this sign-in or token.');
  }

  const rows: ProfileRow[] = [];
  for (const ap of aps) {
    const n = holders.has(ap.id) ? holders.get(ap.id)! : null;
    const base: string[] = [];
    if (!ap.enabled) base.push('Disabled');
    if (!ap.owner) base.push('No owner');
    if (n === 0) base.push('Nobody holds it');
    if (!ap.ents.length) {
      rows.push({ accessProfile: ap.name, source: ap.source, owner: ap.owner, enabled: ap.enabled, entitlement: '', holders: n, findings: ['Empty: grants nothing', ...base] });
      continue;
    }
    for (const e of ap.ents) {
      const others = (where.get(e.id)?.profiles ?? []).filter((p) => p !== ap.name);
      const shared = others.length === 1 ? `Also in ${others[0]}` : others.length > 1 ? `Also in ${others.length} other access profiles` : undefined;
      rows.push({ accessProfile: ap.name, source: ap.source, owner: ap.owner, enabled: ap.enabled, entitlement: e.name, holders: n, findings: shared ? [shared, ...base] : base });
    }
  }
  rows.sort((a, b) => a.accessProfile.localeCompare(b.accessProfile) || a.entitlement.localeCompare(b.entitlement));
  const overlaps = [...where.values()]
    .filter((w) => w.profiles.length > 1)
    .map((w): OverlapRow => ({ entitlement: w.name, source: w.source, profiles: w.profiles.slice().sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => b.profiles.length - a.profiles.length || a.entitlement.localeCompare(b.entitlement));
  notes.push('One row per access profile and entitlement. An entitlement in more than one access profile is listed, not marked as wrong: it can be on purpose.');
  const counted = holders.size > 0 && [...holders.values()].some((n) => n !== null);
  return {
    rows,
    overlaps,
    totals: { accessProfiles: aps.length, entitlements: where.size, shared: overlaps.length, empty: aps.filter((a) => !a.ents.length).length, nobody: counted ? aps.filter((a) => holders.get(a.id) === 0).length : null },
    notes,
  };
}

export const PROFILE_COLUMNS = ['Access profile', 'Source', 'Owner', 'State', 'Entitlement', 'Identities holding the profile', 'Findings'];
export const profileCells = (p: ProfileContents): (string | number | null)[][] => p.rows.map((r) => [r.accessProfile, r.source || null, r.owner || null, r.enabled ? 'enabled' : 'disabled', r.entitlement || null, r.holders, r.findings.join('; ') || null]);
