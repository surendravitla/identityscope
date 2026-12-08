/**
 * Roles and access profiles that no identity holds, and, for chosen sources, entitlements that no
 * identity holds. ISC cannot be asked for these directly, so each item is counted with one search.
 * Read-only (GET and the search).
 */
import { plainReason } from './plain.js';
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface UnusedItem {
  kind: 'Role' | 'Access profile' | 'Entitlement';
  name: string;
  source: string;
  owner: string;
  state: string;
  assigned: string;
  contents: string;
  created: string | null;
}
export interface UnusedAccessResult {
  rows: UnusedItem[];
  checked: { roles: number; accessProfiles: number; entitlements: number };
  notes: string[];
}

export type UnusedWhat = 'roles and access profiles' | 'roles' | 'access profiles';

async function holders(t: Transport, id: string): Promise<number | null> {
  const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query: `@access(id:"${id}")` }, includeNested: false } });
  const n = Number(r.headers['x-total-count']);
  return r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
}

export async function unusedAccess(
  t: Transport,
  o: { what?: UnusedWhat; entitlementSourceIds?: string[]; accessProfileSourceIds?: string[]; max?: number; maxEntitlements?: number; onProgress?: (m: string) => void; onWarning?: (m: string) => void } = {},
): Promise<UnusedAccessResult> {
  const notes: string[] = [];
  const say = (m: string) => {
    notes.push(m);
    o.onWarning?.(m);
  };
  const what = o.what ?? 'roles and access profiles';
  const max = o.max ?? 20_000;
  const items: (UnusedItem & { id: string })[] = [];
  const checked = { roles: 0, accessProfiles: 0, entitlements: 0 };
  const day = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

  if (what !== 'access profiles') {
    o.onProgress?.('Reading roles...');
    try {
      for await (const r of pageList(t, '/roles/v1', {}, { max })) {
        const type = String(obj(r['membership'])['type'] ?? '');
        const aps = arr(r['accessProfiles']).length;
        const ents = arr(r['entitlements']).length;
        items.push({
          id: String(r['id']),
          kind: 'Role',
          name: String(r['name'] ?? r['id']),
          source: '',
          owner: refName(r['owner']) ?? '',
          state: r['enabled'] === false ? 'disabled' : 'enabled',
          assigned: type === 'STANDARD' ? 'by criteria' : type === 'IDENTITY_LIST' ? 'named identities' : r['requestable'] === true ? 'on request' : 'not set',
          contents: [aps ? plural(aps, 'access profile', 'access profiles') : '', ents ? plural(ents, 'entitlement', 'entitlements') : ''].filter(Boolean).join(', ') || 'empty',
          created: day(r['created']),
        });
      }
    } catch (e) {
      say(`Roles could not be read (${plainReason(e)}).`);
    }
  }
  if (what !== 'roles') {
    o.onProgress?.('Reading access profiles...');
    try {
      const only = new Set(o.accessProfileSourceIds ?? []);
      for await (const a of pageList(t, '/access-profiles/v1', {}, { max })) {
        if (only.size && !only.has(String(obj(a['source'])['id'] ?? ''))) continue;
        const ents = arr(a['entitlements']).length;
        items.push({
          id: String(a['id']),
          kind: 'Access profile',
          name: String(a['name'] ?? a['id']),
          source: refName(a['source']) ?? '',
          owner: refName(a['owner']) ?? '',
          state: a['enabled'] === false ? 'disabled' : 'enabled',
          assigned: a['requestable'] === true ? 'on request, or through a role' : 'through a role',
          contents: ents ? plural(ents, 'entitlement', 'entitlements') : 'empty',
          created: day(a['created']),
        });
      }
    } catch (e) {
      say(`Access profiles could not be read (${plainReason(e)}).`);
    }
  }
  const maxEnt = o.maxEntitlements ?? 20_000;
  for (const sourceId of (o.entitlementSourceIds ?? []).filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x))) {
    o.onProgress?.('Reading entitlements of the chosen sources...');
    try {
      let n = 0;
      for await (const e of pageList(t, '/entitlements/v1', { filters: `source.id eq "${sourceId}"` }, { max: maxEnt + 1 })) {
        if (++n > maxEnt) {
          say(`A chosen source has more than ${maxEnt.toLocaleString('en-US')} entitlements; the first ${maxEnt.toLocaleString('en-US')} were checked.`);
          break;
        }
        items.push({
          id: String(e['id']),
          kind: 'Entitlement',
          name: String(e['name'] ?? e['value'] ?? e['id']),
          source: refName(e['source']) ?? '',
          owner: refName(e['owner']) ?? '',
          state: e['privileged'] === true ? 'privileged' : '',
          assigned: e['requestable'] === true ? 'on request, or on the source' : 'on the source, or through a role or access profile',
          contents: str(e['attribute']) ? `${e['attribute']}` : '',
          created: day(e['created']),
        });
      }
    } catch (e) {
      say(`Entitlements of a chosen source could not be read (${plainReason(e)}).`);
    }
  }

  const rows: UnusedItem[] = [];
  for (const [i, it] of items.entries()) {
    if (i % 25 === 0) o.onProgress?.(`Counting who holds each item (${i + 1} of ${items.length})...`);
    if (!/^[\w-]+$/.test(it.id)) continue;
    let n: number | null;
    try {
      n = await holders(t, it.id);
    } catch (e) {
      say(`Counting stopped after ${i} of ${items.length} items (${plainReason(e)}). The list is not complete.`);
      break;
    }
    if (it.kind === 'Role') checked.roles++;
    else if (it.kind === 'Access profile') checked.accessProfiles++;
    else checked.entitlements++;
    if (n === 0) {
      const { id: _id, ...row } = it;
      void _id;
      rows.push(row);
    }
  }
  const order = { Role: 0, 'Access profile': 1, Entitlement: 2 };
  rows.sort((a, b) => order[a.kind] - order[b.kind] || a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
  return { rows, checked, notes };
}
