/**
 * Who owns what: sources, roles, access profiles, entitlements, workflows and
 * identity profiles, with their owners' status, so objects owned by people who
 * left can be handed over before approvals and reviews get stuck. Read-only.
 */
import { pageList, pageSearch, type Transport } from './transport.js';

export type OwnedType = 'Source' | 'Role' | 'Access profile' | 'Entitlement' | 'Workflow' | 'Identity profile';

export interface OwnedObject {
  type: OwnedType;
  name: string;
  id: string;
  source?: string;
  ownerId?: string;
  ownerName?: string;
}

export interface OwnerRow {
  id: string;
  name: string;
  email?: string;
  status: 'active' | 'left' | 'not found';
  lifecycleState?: string;
  counts: Partial<Record<OwnedType, number>>;
  total: number;
}

export interface OwnershipOverview {
  owners: OwnerRow[];
  /** Objects whose owner left or no longer exists. */
  orphaned: (OwnedObject & { ownerStatus: OwnerRow['status']; lifecycleState?: string })[];
  /** Objects with no owner at all, per type. */
  unowned: Partial<Record<OwnedType, number>>;
  totals: Partial<Record<OwnedType, number>>;
  /** All owned objects (to list what one person owns). */
  objects: OwnedObject[];
  notes: string[];
}

const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;

export async function ownershipOverview(t: Transport, onProgress?: (m: string) => void): Promise<OwnershipOverview> {
  const notes: string[] = [];
  const objects: OwnedObject[] = [];
  const totals: Partial<Record<OwnedType, number>> = {};
  const unowned: Partial<Record<OwnedType, number>> = {};
  const add = (type: OwnedType, d: Record<string, unknown>, source?: unknown) => {
    totals[type] = (totals[type] ?? 0) + 1;
    const o = obj(d['owner']);
    const ownerId = typeof o['id'] === 'string' ? o['id'] : undefined;
    if (!ownerId) {
      unowned[type] = (unowned[type] ?? 0) + 1;
      return;
    }
    objects.push({ type, id: String(d['id']), name: String(d['name'] ?? d['id']), source: typeof source === 'string' ? source : undefined, ownerId, ownerName: typeof o['name'] === 'string' ? o['name'] : undefined });
  };
  const step = async (label: string, work: () => Promise<void>) => {
    onProgress?.(`Reading ${label}...`);
    try {
      await work();
    } catch (e) {
      notes.push(`${label}: ${(e as { status?: number }).status === 403 ? 'no permission with the current sign-in or token' : (e as Error).message}`);
    }
  };
  await step('sources', async () => {
    for await (const s of pageList(t, '/sources/v1', {})) add('Source', s);
  });
  await step('roles', async () => {
    for await (const r of pageSearch(t, ['roles'], '*', { includeNested: false, fields: ['id', 'name', 'owner'] })) add('Role', r);
  });
  await step('access profiles', async () => {
    for await (const p of pageSearch(t, ['accessprofiles'], '*', { includeNested: false, fields: ['id', 'name', 'owner', 'source'] })) add('Access profile', p, obj(p['source'])['name']);
  });
  await step('entitlements', async () => {
    let n = 0;
    let total = 0;
    for await (const e of pageList(t, '/entitlements/v1', {}, { withCount: true, onTotal: (x) => (total = x), onWarning: (m) => notes.push(`entitlements: ${m}`) })) {
      add('Entitlement', e, obj(e['source'])['name']);
      if (++n % 5000 === 0) onProgress?.(`Reading entitlements: ${n.toLocaleString('en-US')}${total ? ` of ${total.toLocaleString('en-US')}` : ''}...`);
    }
  });
  await step('workflows', async () => {
    for await (const w of pageList(t, '/workflows/v1', {})) add('Workflow', w);
  });
  await step('identity profiles', async () => {
    for await (const p of pageList(t, '/identity-profiles/v1', {})) add('Identity profile', p);
  });

  // The owners' own status.
  onProgress?.('Checking the owners...');
  const ids = [...new Set(objects.map((o) => o.ownerId!))];
  const found = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    for await (const d of pageSearch(t, ['identities'], `id:(${chunk.map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'name', 'displayName', 'email', 'inactive', 'attributes'] })) {
      if (chunk.includes(String(d['id']))) found.set(String(d['id']), d);
    }
  }
  const owners = new Map<string, OwnerRow>();
  for (const o of objects) {
    let row = owners.get(o.ownerId!);
    if (!row) {
      const d = found.get(o.ownerId!);
      const lc = d ? (obj(d['attributes'])['cloudLifecycleState'] as string | undefined) : undefined;
      row = {
        id: o.ownerId!,
        name: d ? String(d['displayName'] ?? d['name'] ?? o.ownerName ?? o.ownerId) : o.ownerName ?? o.ownerId!,
        email: d && typeof d['email'] === 'string' ? d['email'] : undefined,
        status: !d ? 'not found' : d['inactive'] === true || LEFT.test(lc ?? '') ? 'left' : 'active',
        lifecycleState: lc,
        counts: {},
        total: 0,
      };
      owners.set(o.ownerId!, row);
    }
    row.counts[o.type] = (row.counts[o.type] ?? 0) + 1;
    row.total++;
  }
  const orphaned = objects
    .filter((o) => owners.get(o.ownerId!)!.status !== 'active')
    .map((o) => ({ ...o, ownerName: owners.get(o.ownerId!)!.name, ownerStatus: owners.get(o.ownerId!)!.status, lifecycleState: owners.get(o.ownerId!)!.lifecycleState }))
    .sort((a, b) => a.ownerName!.localeCompare(b.ownerName!) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  const ownerList = [...owners.values()].sort((a, b) => Number(a.status === 'active') - Number(b.status === 'active') || b.total - a.total || a.name.localeCompare(b.name));
  return { owners: ownerList, orphaned, unowned, totals, objects, notes };
}
