/**
 * The identities behind a number of the reports "Number of members per role" and "Number of
 * members per access profile". Read-only (GET and the search).
 */
import { pageList, pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export interface MemberRow {
  identity: string;
  username: string;
  email: string;
  state: string;
  department: string;
  manager: string;
}
export interface Members {
  kind: 'Role' | 'Access profile';
  name: string;
  rows: MemberRow[];
  notes: string[];
}

export async function membersOf(t: Transport, o: { kind: 'ROLE' | 'ACCESS_PROFILE'; name: string; source?: string; onProgress?: (m: string) => void }): Promise<Members> {
  const notes: string[] = [];
  const kind = o.kind === 'ROLE' ? 'Role' : 'Access profile';
  o.onProgress?.(`Looking up the ${kind.toLowerCase()}...`);
  // The count reports group by name, so the item is found by its name. Two items can share one.
  const ids: string[] = [];
  for await (const x of pageList(t, o.kind === 'ROLE' ? '/roles/v1' : '/access-profiles/v1', { filters: `name eq ${JSON.stringify(o.name)}` }, { max: 50 })) {
    if (o.kind === 'ACCESS_PROFILE' && o.source && str(obj(x['source'])['name']) !== o.source) continue;
    if (/^[\w-]+$/.test(String(x['id']))) ids.push(String(x['id']));
  }
  if (!ids.length) throw Object.assign(new Error(`${kind} "${o.name}" was not found in ISC. It may have been renamed or deleted since the report ran.`), { status: 404 });
  if (ids.length > 1) notes.push(`${ids.length} ${kind.toLowerCase()}s are called "${o.name}". The list holds the members of all of them.`);
  const rows: MemberRow[] = [];
  const query = `@access(${ids.map((id) => `id:"${id}"`).join(' OR ')})`;
  for await (const p of pageSearch(t, ['identities'], query, { includeNested: false, max: 500_000 })) {
    const a = obj(p['attributes']);
    rows.push({
      identity: str(p['displayName']) ?? str(p['name']) ?? String(p['id']),
      username: str(p['name']) ?? '',
      email: str(p['email']) ?? '',
      state: str(a['cloudLifecycleState']) ?? (p['inactive'] === true ? 'inactive' : ''),
      department: str(a['department']) ?? '',
      manager: str(obj(p['manager'])['displayName']) ?? str(obj(p['manager'])['name']) ?? '',
    });
    if (rows.length % 5000 === 0) o.onProgress?.(`Members read: ${rows.length.toLocaleString('en-US')}`);
  }
  rows.sort((x, y) => x.identity.localeCompare(y.identity));
  notes.push('Read from ISC now, so the number can differ slightly from a report that ran earlier.');
  return { kind, name: o.name, rows, notes };
}
export const MEMBER_COLUMNS = ['Identity', 'Username', 'Email', 'Lifecycle state', 'Department', 'Manager'];
export const memberCells = (m: Members): (string | null)[][] => m.rows.map((r) => [r.identity, r.username || null, r.email || null, r.state || null, r.department || null, r.manager || null]);
