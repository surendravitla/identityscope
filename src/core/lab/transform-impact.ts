/**
 * Where each transform is used, before you change it: identity profile
 * mappings, other transforms (followed through chains of references) and
 * source provisioning policies, with how many people each identity profile
 * covers. Also lists transforms nothing uses. Read-only.
 */
import { pageList, type Transport } from '../transport.js';
import { readMappings, readTransforms } from './transform-people.js';

export interface ImpactUse {
  kind: 'Identity profile' | 'Transform' | 'Provisioning policy';
  /** Profile, transform or "Source (CREATE)". */
  where: string;
  /** Identity attribute or account field, when there is one. */
  detail?: string;
  /** The transforms between this use and the transform: ["Clean Name", "Build Email"]. Empty when used directly. */
  via: string[];
  profileId?: string;
  sourceId?: string;
}

export interface TransformUsage {
  name: string;
  id: string;
  type: string;
  uses: ImpactUse[];
  direct: number;
  /** People in the identity profiles that use it (directly or through other transforms). null when unknown. */
  people: number | null;
}

export interface ImpactOverview {
  transforms: TransformUsage[];
  unused: string[];
  profiles: { id: string; name: string; people: number | null }[];
  policiesRead: number;
  notes: string[];
}

export interface Definition {
  kind: ImpactUse['kind'];
  where: string;
  detail?: string;
  def: unknown;
  profileId?: string;
  sourceId?: string;
}

/** Names (or ids) of the transforms a definition refers to with "reference". */
export function referencesIn(def: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(def)) {
    for (const x of def) referencesIn(x, out);
  } else if (def && typeof def === 'object') {
    const o = def as Record<string, unknown>;
    if (o['type'] === 'reference') {
      const id = (o['attributes'] as Record<string, unknown> | undefined)?.['id'];
      if (typeof id === 'string') out.add(id);
    }
    for (const v of Object.values(o)) referencesIn(v, out);
  }
  return out;
}

/** Every use of each transform, following chains. Pure: for tests and for the server. */
export function impactFrom(transforms: Record<string, unknown>[], definitions: Definition[], people: Map<string, number | null>): Omit<ImpactOverview, 'policiesRead' | 'notes' | 'profiles'> {
  const all: Definition[] = [
    ...transforms.map((t) => ({ kind: 'Transform' as const, where: String(t['name'] ?? t['id']), def: { type: t['type'], attributes: t['attributes'] } })),
    ...definitions,
  ];
  const refs = all.map((d) => referencesIn(d.def));
  const keyOf = (t: Record<string, unknown>) => [String(t['name'] ?? ''), String(t['id'] ?? '')].filter(Boolean);
  const out: TransformUsage[] = [];
  for (const t of transforms) {
    const name = String(t['name'] ?? t['id']);
    // Breadth first: names that lead to this transform, each with the chain that got there.
    const chains = new Map<string, string[]>(keyOf(t).map((k) => [k, []]));
    const uses: ImpactUse[] = [];
    const seen = new Set<number>();
    let frontier = [...chains.keys()];
    for (let depth = 0; frontier.length && depth < 20; depth++) {
      const next: string[] = [];
      all.forEach((d, i) => {
        if (seen.has(i) || (d.kind === 'Transform' && d.where === name)) return;
        const hit = frontier.find((k) => refs[i]!.has(k));
        if (hit === undefined) return;
        seen.add(i);
        const via = chains.get(hit)!;
        uses.push({ kind: d.kind, where: d.where, detail: d.detail, via, profileId: d.profileId, sourceId: d.sourceId });
        if (d.kind === 'Transform') {
          const user = transforms.find((x) => String(x['name'] ?? x['id']) === d.where);
          for (const k of user ? keyOf(user) : [d.where]) {
            if (!chains.has(k)) {
              chains.set(k, [d.where, ...via]);
              next.push(k);
            }
          }
        }
      });
      frontier = next;
    }
    const profileIds = [...new Set(uses.filter((u) => u.profileId).map((u) => u.profileId!))];
    const counts = profileIds.map((id) => people.get(id));
    out.push({
      name,
      id: String(t['id'] ?? ''),
      type: String(t['type'] ?? ''),
      uses: uses.sort((a, b) => a.via.length - b.via.length || a.kind.localeCompare(b.kind) || a.where.localeCompare(b.where)),
      direct: uses.filter((u) => !u.via.length).length,
      people: counts.some((c) => c === null || c === undefined) ? null : counts.reduce<number>((s, c) => s + (c ?? 0), 0),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { transforms: out, unused: out.filter((x) => !x.uses.length).map((x) => x.name) };
}

export interface Policy {
  name?: string;
  usageType?: string;
  fields?: { name?: string; transform?: unknown; attributes?: Record<string, unknown>; isRequired?: boolean; type?: string }[];
}

export async function readPolicies(t: Transport, sourceId: string): Promise<Policy[]> {
  const r = await t.request({ method: 'GET', path: `/sources/v1/${encodeURIComponent(sourceId)}/provisioning-policies` });
  return Array.isArray(r.data) ? (r.data as Policy[]) : [];
}

async function peopleIn(t: Transport, profileId: string): Promise<number | null> {
  try {
    const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query: `identityProfile.id:"${profileId}"` }, includeNested: false } });
    const n = Number(r.headers['x-total-count']);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export async function transformImpact(t: Transport, onProgress?: (m: string) => void): Promise<ImpactOverview> {
  const notes: string[] = [];
  onProgress?.('Reading transforms and identity profiles...');
  const [transforms, mappings] = await Promise.all([readTransforms(t), readMappings(t)]);
  const defs: Definition[] = mappings.map((m) => ({ kind: 'Identity profile', where: m.profile, detail: m.attribute, def: m.transformDefinition, profileId: m.profileId }));
  const sources: Record<string, unknown>[] = [];
  for await (const s of pageList(t, '/sources/v1', {})) sources.push(s);
  let policiesRead = 0;
  let refused = 0;
  for (const [i, s] of sources.entries()) {
    onProgress?.(`Reading provisioning policies... ${i + 1} of ${sources.length} sources`);
    const id = String(s['id'] ?? '');
    if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
    let policies: Policy[];
    try {
      policies = await readPolicies(t, id);
    } catch (e) {
      refused++;
      if ((e as { status?: number }).status !== 403 && (e as { status?: number }).status !== 404) throw e;
      continue;
    }
    policiesRead += policies.length;
    for (const p of policies) {
      for (const f of p.fields ?? []) {
        if (f.transform) defs.push({ kind: 'Provisioning policy', where: `${s['name']} (${p.usageType ?? p.name ?? 'policy'})`, detail: f.name, def: f.transform, sourceId: id });
      }
    }
  }
  if (refused) notes.push(`The provisioning policies of ${refused} source${refused === 1 ? '' : 's'} could not be read (no permission), so uses there are not shown.`);
  onProgress?.('Counting identities per identity profile...');
  const profileIds = [...new Map(mappings.map((m) => [m.profileId, m.profile])).entries()];
  const people = new Map<string, number | null>();
  for (const [id] of profileIds) people.set(id, await peopleIn(t, id));
  const r = impactFrom(transforms, defs, people);
  notes.push('Rules run code that IdentityScope cannot read, so anything a rule does is not included.');
  return { ...r, profiles: profileIds.map(([id, name]) => ({ id, name, people: people.get(id) ?? null })), policiesRead, notes };
}
