import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Cron } from 'croner';
import { runReport } from '../core/engine.js';
import type { Transport } from '../core/transport.js';
import type { ReportResult } from '../core/types.js';
import type { Job, RunnerConfig } from './config.js';
import { transportFor } from './credentials.js';
import { createMailer, sendEmail, sendWebhook, type Mailer } from './delivery.js';
import { loadReport } from './loader.js';
import { checkRecipients } from './recipients.js';
import { writeOutputs } from './write.js';

export interface JobOutcome {
  job: string;
  ok: boolean;
  rows?: number;
  files: string[];
  delivered: string[];
  skipped?: string;
  error?: string;
  durationMs: number;
}

export interface RunnerDeps {
  transport?: Transport;
  mailer?: Mailer;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  now?: () => Date;
}

const defaultLog = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

export async function runJob(config: RunnerConfig, job: Job, deps: RunnerDeps = {}): Promise<JobOutcome> {
  const log = deps.log ?? defaultLog;
  const started = Date.now();
  const outcome: JobOutcome = { job: job.name, ok: false, files: [], delivered: [], durationMs: 0 };
  try {
    const def = loadReport(job.report, config.reportsDir ? [config.reportsDir] : []);
    const transport =
      deps.transport ?? transportFor(config.tenant, (ms, reason) => log(`[${job.name}] waiting ${Math.round(ms / 1000)}s (${reason})`));
    log(`[${job.name}] running "${def.name}"${job.scope ? ' (restricted)' : ''}`);
    const result: ReportResult = await runReport(def, {
      transport,
      params: job.params,
      scope: job.scope,
      now: deps.now?.(),
      onProgress: (m) => log(`[${job.name}] ${m}`),
    });
    outcome.rows = result.stats.rows;
    for (const w of result.warnings) log(`[${job.name}] note: ${w}`);
    if (result.stats.rows === 0 && job.skipWhenEmpty) {
      outcome.skipped = 'no rows';
      outcome.ok = true;
      log(`[${job.name}] no rows; nothing sent`);
      return outcome;
    }
    outcome.files = writeOutputs(result, job.formats, join(config.output.dir, job.name), job.name);
    log(`[${job.name}] ${result.stats.rows} rows, saved ${outcome.files.length} file(s)`);
    const failures: string[] = [];
    if (job.email && config.email) {
      try {
        let email = job.email;
        if (email.verifyRecipients !== false) {
          const all = [...email.to, ...(email.cc ?? [])];
          const checks = await checkRecipients(transport, all, email.allowUnverified);
          const refused = checks.filter((c) => !c.ok);
          for (const r of refused) log(`[${job.name}] not sending to ${r.email}: ${r.reason}`);
          if (refused.length) failures.push(`not sent to ${refused.map((r) => `${r.email} (${r.reason})`).join(', ')}`);
          const okSet = new Set(checks.filter((c) => c.ok).map((c) => c.email.toLowerCase()));
          email = { ...email, to: email.to.filter((a) => okSet.has(a.toLowerCase())), cc: (email.cc ?? []).filter((a) => okSet.has(a.toLowerCase())) };
        }
        if (email.to.length + (email.cc?.length ?? 0) > 0) {
          const mailer = deps.mailer ?? createMailer(config.email);
          outcome.delivered.push(await sendEmail(mailer, config.email, { ...email, to: email.to.length ? email.to : email.cc!, cc: email.to.length ? email.cc : [] }, result, job.formats, job.name));
          audit(config, { job: job.name, report: def.id, rows: result.stats.rows, to: [...email.to, ...(email.cc ?? [])], formats: job.formats });
        }
      } catch (e) {
        failures.push(`email failed: ${(e as Error).message}`);
      }
    }
    if (job.webhook) {
      try {
        outcome.delivered.push(await sendWebhook(job.webhook, result, deps.fetch));
      } catch (e) {
        failures.push(`webhook failed: ${(e as Error).message}`);
      }
    }
    for (const d of outcome.delivered) log(`[${job.name}] sent ${d}`);
    if (config.output.keepDays) prune(join(config.output.dir, job.name), job.name, config.output.keepDays, deps.now?.() ?? new Date());
    if (failures.length > 0) {
      outcome.error = failures.join('; ');
      log(`[${job.name}] ${outcome.error}`);
    } else {
      outcome.ok = true;
    }
  } catch (e) {
    outcome.error = (e as Error).message;
    log(`[${job.name}] failed: ${outcome.error}`);
  } finally {
    outcome.durationMs = Date.now() - started;
  }
  return outcome;
}

/** Append-only record of every email delivery: when, which report, how many rows, to whom. */
function audit(config: RunnerConfig, entry: Record<string, unknown>): void {
  try {
    const dir = join(dirname(config.file), 'logs');
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'deliveries.log'), JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n');
  } catch {
    /* the delivery itself succeeded; the log is best effort */
  }
}

/** Deletes this job's own output files older than the retention period. */
function prune(dir: string, base: string, keepDays: number, now: Date): void {
  const limit = now.getTime() - keepDays * 86_400_000;
  const mine = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{8}-\\d{6}\\.(xlsx|csv|html|json)$`);
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const f of entries) {
    if (!mine.test(f)) continue;
    const p = join(dir, f);
    if (statSync(p).mtimeMs < limit) unlinkSync(p);
  }
}

/** Runs every job (or the named ones) once, one after another. */
export async function runOnce(config: RunnerConfig, names: string[] = [], deps: RunnerDeps = {}): Promise<JobOutcome[]> {
  const jobs = names.length ? config.jobs.filter((j) => names.includes(j.name)) : config.jobs;
  const unknown = names.filter((n) => !config.jobs.some((j) => j.name === n));
  if (unknown.length) throw new Error(`Unknown job(s): ${unknown.join(', ')}`);
  const out: JobOutcome[] = [];
  for (const job of jobs) out.push(await runJob(config, job, deps));
  return out;
}

/** Starts the scheduler. Jobs never overlap with themselves. Returns a stop function. */
export function startScheduler(config: RunnerConfig, deps: RunnerDeps = {}): { stop: () => void; next: () => { job: string; at: string | null }[] } {
  const log = deps.log ?? defaultLog;
  const crons: { job: string; cron: Cron }[] = [];
  for (const job of config.jobs) {
    if (!job.schedule) {
      log(`[${job.name}] has no schedule; run it with --once`);
      continue;
    }
    const cron = new Cron(job.schedule, { timezone: job.timezone, protect: true, name: job.name }, async () => {
      await runJob(config, job, deps);
    });
    crons.push({ job: job.name, cron });
    log(`[${job.name}] scheduled "${job.schedule}"${job.timezone ? ` (${job.timezone})` : ''}, next run ${cron.nextRun()?.toISOString() ?? 'never'}`);
  }
  return {
    stop: () => crons.forEach((c) => c.cron.stop()),
    next: () => crons.map((c) => ({ job: c.job, at: c.cron.nextRun()?.toISOString() ?? null })),
  };
}
