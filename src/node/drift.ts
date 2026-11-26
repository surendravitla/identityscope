/**
 * Drift check: mark one configuration snapshot as the approved baseline (for
 * example the day a release went to production), then compare the tenant as
 * it is now against it. The baseline is copied when it is approved, so later
 * snapshots of the same day cannot change it. Stored on this computer,
 * owner-only. Read-only on the tenant.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KindComparison } from '../core/compare.js';
import { diffSnapshots, type ConfigSnapshot } from './changes.js';

export interface Baseline {
  day: string;
  note: string;
  by: string;
  approvedAt: string;
}

export interface DriftReport {
  baseline: Baseline;
  checked: string;
  kinds: KindComparison[];
  totals: { added: number; removed: number; changed: number; same: number };
}

export class Baselines {
  constructor(private readonly dir: string) {}
  private file(tenant: string): string {
    return join(this.dir, `${tenant.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  }
  get(tenant: string): { baseline: Baseline; snapshot: ConfigSnapshot } | undefined {
    const f = this.file(tenant);
    if (!existsSync(f)) return undefined;
    return JSON.parse(readFileSync(f, 'utf8')) as { baseline: Baseline; snapshot: ConfigSnapshot };
  }
  set(tenant: string, baseline: Baseline, snapshot: ConfigSnapshot): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const f = this.file(tenant);
    writeFileSync(f, JSON.stringify({ baseline, snapshot }), { mode: 0o600 });
    try {
      chmodSync(f, 0o600);
    } catch {
      /* not supported on every file system */
    }
  }
  clear(tenant: string): void {
    const f = this.file(tenant);
    if (existsSync(f)) unlinkSync(f);
  }
}

export function drift(baseline: Baseline, approved: ConfigSnapshot, now: ConfigSnapshot): DriftReport {
  const kinds = diffSnapshots(approved, now);
  return {
    baseline,
    checked: now.taken,
    kinds,
    totals: {
      added: kinds.reduce((s, k) => s + k.onlyB.length, 0),
      removed: kinds.reduce((s, k) => s + k.onlyA.length, 0),
      changed: kinds.reduce((s, k) => s + k.different.length, 0),
      same: kinds.reduce((s, k) => s + k.same, 0),
    },
  };
}
