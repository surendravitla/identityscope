import { mergeDays, type DeliveryDays } from '../core/trigger-deliveries.js';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CheckPrevious, CheckResult, CheckStatus } from '../core/checks.js';

/**
 * Local memory of past checks and scheduled runs, per tenant: the numbers for
 * trends, the status, and identifiers of rows already seen (to tell what is
 * new). It holds no report data beyond those identifiers. Owner-only file.
 */
export interface TrendPoint {
  at: string;
  value: number | null;
  status: CheckStatus;
}

interface CheckMemory {
  points: TrendPoint[];
  keys?: string[];
  status?: CheckStatus;
  summary?: string;
}

interface TenantMemory {
  checks: Record<string, CheckMemory>;
  /** Event trigger deliveries per subscription and day, and the first day anything was kept. */
  deliveries?: { first: string; days: DeliveryDays };
  jobs: Record<string, { at: string; keys: string[]; status?: CheckStatus; statuses?: Record<string, CheckStatus> }>;
}

interface HistoryFile {
  version: 1;
  tenants: Record<string, TenantMemory>;
}

const MAX_POINTS = 400;

export class History {
  private data: HistoryFile;

  constructor(private readonly file: string) {
    this.data = History.read(file);
  }

  private static read(file: string): HistoryFile {
    try {
      const d = JSON.parse(readFileSync(file, 'utf8')) as HistoryFile;
      if (d && d.version === 1 && d.tenants) return d;
    } catch {
      /* no history yet */
    }
    return { version: 1, tenants: {} };
  }

  private tenant(t: string): TenantMemory {
    const key = t.toLowerCase();
    return (this.data.tenants[key] ??= { checks: {}, jobs: {} });
  }

  save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows */
    }
  }

  previousChecks(tenant: string): Record<string, CheckPrevious & { status?: CheckStatus }> {
    const out: Record<string, CheckPrevious & { status?: CheckStatus }> = {};
    for (const [id, m] of Object.entries(this.tenant(tenant).checks)) {
      const last = m.points[m.points.length - 1];
      out[id] = { value: last?.value ?? null, keys: m.keys, status: m.status };
    }
    return out;
  }

  recordChecks(tenant: string, results: CheckResult[], at = new Date().toISOString()): void {
    const t = this.tenant(tenant);
    for (const r of results) {
      const m = (t.checks[r.id] ??= { points: [] });
      m.points.push({ at, value: r.value, status: r.status });
      if (m.points.length > MAX_POINTS) m.points.splice(0, m.points.length - MAX_POINTS);
      if (r.status !== 'error') m.keys = r.keys;
      m.status = r.status;
      m.summary = r.summary;
      if (r.deliveries) this.mergeDeliveries(tenant, r.deliveries, new Date(at));
    }
    this.save();
  }

  private mergeDeliveries(tenant: string, seen: DeliveryDays, now: Date): void {
    const t = this.tenant(tenant);
    const kept = t.deliveries ?? { first: now.toISOString().slice(0, 10), days: {} };
    t.deliveries = { first: kept.first, days: mergeDays(kept.days, seen, now) };
  }

  /** Keeps what one read of the delivery results saw. Counts only: no event content. */
  recordDeliveries(tenant: string, seen: DeliveryDays, now = new Date()): void {
    this.mergeDeliveries(tenant, seen, now);
    this.save();
  }

  deliveries(tenant: string): { first?: string; days: DeliveryDays } {
    const d = this.tenant(tenant).deliveries;
    return { first: d?.first, days: d?.days ?? {} };
  }

  trends(tenant: string): Record<string, { points: TrendPoint[]; status?: CheckStatus; summary?: string }> {
    const out: Record<string, { points: TrendPoint[]; status?: CheckStatus; summary?: string }> = {};
    for (const [id, m] of Object.entries(this.tenant(tenant).checks)) out[id] = { points: m.points, status: m.status, summary: m.summary };
    return out;
  }

  jobMemory(tenant: string, job: string) {
    return this.tenant(tenant).jobs[job];
  }

  rememberJob(tenant: string, job: string, keys: string[], statuses?: Record<string, CheckStatus>): void {
    this.tenant(tenant).jobs[job] = { at: new Date().toISOString(), keys: keys.slice(0, 5000), statuses };
    this.save();
  }
}
