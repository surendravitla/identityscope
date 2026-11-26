/**
 * Configuration change history: a daily snapshot of sources, transforms,
 * identity profiles, roles, access profiles and workflows (secrets hidden,
 * IDs and timestamps removed), kept on this computer, so you can see what
 * changed between two days. Read-only on the tenant.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPARE_KINDS, compareMaps, snapshot, type CompareKind, type KindComparison } from '../core/compare.js';
import type { Transport } from '../core/transport.js';

export interface ConfigSnapshot {
  tenant: string;
  taken: string;
  kinds: Partial<Record<CompareKind, Record<string, unknown>>>;
  errors: Partial<Record<CompareKind, string>>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FILES = 400;

export class ChangeHistory {
  constructor(private readonly dir: string) {}

  private tenantDir(tenant: string): string {
    return join(this.dir, tenant.replace(/[^A-Za-z0-9._-]/g, '_'));
  }

  /** Days with a snapshot, newest first. */
  list(tenant: string): string[] {
    const d = this.tenantDir(tenant);
    if (!existsSync(d)) return [];
    return readdirSync(d)
      .filter((f) => DATE.test(f.replace(/\.json$/, '')) && f.endsWith('.json'))
      .map((f) => f.slice(0, 10))
      .sort()
      .reverse();
  }

  load(tenant: string, day: string): ConfigSnapshot | undefined {
    if (!DATE.test(day)) return undefined;
    const f = join(this.tenantDir(tenant), `${day}.json`);
    if (!existsSync(f)) return undefined;
    return JSON.parse(readFileSync(f, 'utf8')) as ConfigSnapshot;
  }

  save(s: ConfigSnapshot): string {
    const d = this.tenantDir(s.tenant);
    mkdirSync(d, { recursive: true, mode: 0o700 });
    const day = s.taken.slice(0, 10);
    const f = join(d, `${day}.json`);
    writeFileSync(f, JSON.stringify(s), { mode: 0o600 });
    try {
      chmodSync(f, 0o600);
    } catch {
      /* not supported on every file system */
    }
    for (const old of this.list(s.tenant).slice(MAX_FILES)) unlinkSync(join(d, `${old}.json`));
    return day;
  }
}

export async function takeSnapshot(t: Transport, tenant: string, now: Date = new Date(), onProgress?: (m: string) => void): Promise<ConfigSnapshot> {
  const out: ConfigSnapshot = { tenant, taken: now.toISOString(), kinds: {}, errors: {} };
  for (const { kind, label } of COMPARE_KINDS.filter((k) => !k.optIn)) {
    onProgress?.(`Reading ${label.toLowerCase()}...`);
    try {
      out.kinds[kind] = Object.fromEntries(await snapshot(t, kind));
    } catch (e) {
      out.errors[kind] = (e as { status?: number }).status === 403 ? 'No permission' : (e as Error).message;
    }
  }
  return out;
}

/** What changed from an older snapshot to a newer one: "only in A" means removed, "only in B" means added. */
export function diffSnapshots(older: ConfigSnapshot, newer: ConfigSnapshot): KindComparison[] {
  return COMPARE_KINDS.filter((k) => !k.optIn).map(({ kind, label }) => {
    const err = newer.errors[kind] ?? older.errors[kind];
    if (err || !older.kinds[kind] || !newer.kinds[kind]) return { kind, label, onlyA: [], onlyB: [], different: [], same: 0, error: err ?? 'Not in both snapshots' };
    return compareMaps(kind, label, new Map(Object.entries(older.kinds[kind]!)), new Map(Object.entries(newer.kinds[kind]!)));
  });
}
