/**
 * Owner statement: one page for one owner about what they own, how many identities or accounts
 * each thing has, and what needs their attention. Read-only.
 */
import type { OwnedObject, OwnerRow, OwnershipOverview } from './ownership.js';
import type { Transport } from './transport.js';
import type { Cell } from './types.js';

const quote = (x: string) => JSON.stringify(x);

async function accountCount(t: Transport, filters: string): Promise<number | null> {
  const res = await t.request({ method: 'GET', path: '/accounts/v1', query: { filters, limit: 1, offset: 0, count: true } });
  const n = Number(res.headers['x-total-count']);
  return res.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
}
async function holders(t: Transport, id: string): Promise<number | null> {
  const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: ['identities'], query: { query: `@access(id:${quote(id)})` }, includeNested: false } });
  const n = Number(r.headers['x-total-count']);
  return r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
}

export interface StatementLine {
  type: string;
  name: string;
  source?: string;
  /** Accounts for a source, identities for a role or access profile; null when not counted. */
  size: number | null;
  sizeUnit: string;
  attention: string[];
}

export interface OwnerStatement {
  owner: OwnerRow;
  lines: StatementLine[];
  attention: number;
  counted: number;
  notes: string[];
}

/** Sizes are counted for the first `maxCounted` sources, roles and access profiles; entitlements are listed without a count. */
export async function ownerStatement(t: Transport, overview: OwnershipOverview, ownerId: string, o: { maxCounted?: number; onProgress?: (m: string) => void } = {}): Promise<OwnerStatement> {
  const owner = overview.owners.find((x) => x.id === ownerId);
  if (!owner) throw new Error('This owner is not in the ownership that was read. Read ownership again.');
  const mine: OwnedObject[] = overview.objects.filter((x) => x.ownerId === ownerId);
  const order = ['Source', 'Role', 'Access profile', 'Identity profile', 'Workflow', 'Entitlement'];
  mine.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.name.localeCompare(b.name));
  const max = o.maxCounted ?? 60;
  const lines: StatementLine[] = [];
  const notes: string[] = [];
  let counted = 0;
  for (const x of mine) {
    const line: StatementLine = { type: x.type, name: x.name, source: x.source, size: null, sizeUnit: '', attention: [] };
    const countable = x.type === 'Source' || x.type === 'Role' || x.type === 'Access profile';
    if (countable && counted < max && /^[A-Za-z0-9-]{1,64}$/.test(x.id)) {
      counted++;
      o.onProgress?.(`Counting ${x.type.toLowerCase()} ${counted}: ${x.name}`);
      try {
        if (x.type === 'Source') {
          line.size = await accountCount(t, `sourceId eq ${quote(x.id)}`);
          line.sizeUnit = 'accounts';
          const un = await accountCount(t, `sourceId eq ${quote(x.id)} and uncorrelated eq true`);
          if (un) line.attention.push(`${un.toLocaleString('en-US')} accounts are not linked to an identity`);
        } else {
          line.size = await holders(t, x.id);
          line.sizeUnit = 'identities';
          if (line.size === 0) line.attention.push('Nobody has it');
        }
      } catch (e) {
        line.attention.push(`Could not be counted (${(e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message.split('\n')[0]})`);
      }
    }
    lines.push(line);
  }
  if (mine.filter((x) => x.type !== 'Entitlement' && x.type !== 'Workflow' && x.type !== 'Identity profile').length > max) notes.push(`Sizes were counted for the first ${max} sources, roles and access profiles.`);
  if (owner.status !== 'active') notes.push(`This owner ${owner.status === 'left' ? `has left (${owner.lifecycleState ?? 'inactive'})` : 'is no longer an identity in ISC'}: everything below needs a new owner.`);
  return { owner, lines, attention: lines.filter((l) => l.attention.length).length, counted, notes };
}

export const statementTable = (s: OwnerStatement): { columns: string[]; rows: Cell[][] } => ({
  columns: ['Type', 'Name', 'Source', 'Size', 'Unit', 'Needs attention'],
  rows: s.lines.map((l) => [l.type, l.name, l.source ?? null, l.size, l.sizeUnit || null, l.attention.join('; ') || null]),
});
