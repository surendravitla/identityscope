/**
 * Small things kept on this computer per tenant, for the Warnings page:
 * identity counts over time (for the forecast) and who held ISC admin rights
 * at the last look (to mark new ones). Owner-only files, no secrets.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CountPoint } from '../core/warnings.js';

function read<T>(file: string, fallback: T): T {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (file: string, v: unknown) => writeFileSync(file, JSON.stringify(v, null, 2), { mode: 0o600 });

/** Keeps one count per day per tenant, at most three years. */
export function recordCount(home: string, tenant: string, p: CountPoint): CountPoint[] {
  const file = join(home, 'identity-counts.json');
  const all = read<Record<string, CountPoint[]>>(file, {});
  const list = (all[tenant] ?? []).filter((x) => x.date !== p.date);
  list.push(p);
  list.sort((a, b) => a.date.localeCompare(b.date));
  all[tenant] = list.slice(-1100);
  write(file, all);
  return all[tenant]!;
}

export const readCounts = (home: string, tenant: string): CountPoint[] => read<Record<string, CountPoint[]>>(join(home, 'identity-counts.json'), {})[tenant] ?? [];

/** Returns the IDs that are new since the last look (none on the first look) and remembers the current ones. */
export function newAdmins(home: string, tenant: string, ids: string[], at: string): { fresh: Set<string>; since: string | null } {
  const file = join(home, 'isc-admins-seen.json');
  const all = read<Record<string, { ids: string[]; at: string }>>(file, {});
  const prev = all[tenant];
  const fresh = new Set(prev ? ids.filter((i) => !prev.ids.includes(i)) : []);
  all[tenant] = { ids: [...new Set(ids)], at };
  write(file, all);
  return { fresh, since: prev?.at ?? null };
}
