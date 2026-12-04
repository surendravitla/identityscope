import { rememberSourceCounts } from './page-store.js';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Cron } from 'croner';
import { CHECKS, OVERVIEW_DEFAULT, checkLines, checksHeadline, checksTable, gotWorse, runChecks, type CheckSetting } from '../core/checks.js';
import { countIdentities, type PeopleEndingSettings } from '../core/warnings.js';
import { recordCount } from './keep.js';
import { acceptedFor } from './exceptions.js';
import { runReport } from '../core/engine.js';
import type { Transport } from '../core/transport.js';
import type { ReportResult } from '../core/types.js';
import type { Job, RunnerConfig } from './config.js';
import { transportFor } from './credentials.js';
import { createMailer, sendEmail, sendWebhook, type Mailer } from './delivery.js';
import { ChangeHistory, takeSnapshot } from './changes.js';
import { History } from './history.js';
import { checkAllTenants, overviewHeadline, overviewLines, overviewTable, TenantRegistry } from './tenants.js';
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
  /** For the all-tenants check: makes the connection of each tenant (tests). */
  tenantTransport?: (c: { baseUrl: string; clientId: string; clientSecret: string }) => Transport;
}

/** The report name scheduled jobs use to run the instant check. */
export const INSTANT_CHECK = '@instant-check';
/** The instant check across every tenant of the partner overview, in one summary. */
export const ALL_TENANTS_CHECK = '@all-tenants-check';
/** Jobs that are not a report. */
export const isSpecialJob = (report: string) => report === INSTANT_CHECK || report === ALL_TENANTS_CHECK;

/** Limits for the instant check, as saved from the screen (settings.json next to the schedules). */
export function readCheckSettings(dir: string): Record<string, CheckSetting> {
  try {
    const s = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { checks?: Record<string, CheckSetting> };
    return s.checks ?? {};
  } catch {
    return {};
  }
}

/** The checks the All tenants overview runs: the ones picked on its screen, else the quick default set. */
export function readOverviewChecks(dir: string): string[] {
  let picked: unknown;
  try {
    picked = (JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { overviewChecks?: unknown }).overviewChecks;
  } catch {
    picked = undefined;
  }
  const known = new Set(CHECKS.map((c) => c.id));
  const ids = Array.isArray(picked) ? picked.map(String).filter((x) => known.has(x)) : [];
  return ids.length ? CHECKS.map((c) => c.id).filter((id) => ids.includes(id)) : OVERVIEW_DEFAULT;
}

/** Where people's end date is kept, as saved on the Warnings page. */
export function readPeopleSettings(dir: string): PeopleEndingSettings {
  try {
    const s = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { warnings?: { people?: PeopleEndingSettings } };
    return s.warnings?.people ?? {};
  } catch {
    return {};
  }
}

const defaultLog = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

export async function runJob(config: RunnerConfig, job: Job, deps: RunnerDeps = {}): Promise<JobOutcome> {
  const log = deps.log ?? defaultLog;
  const started = Date.now();
  const outcome: JobOutcome = { job: job.name, ok: false, files: [], delivered: [], durationMs: 0 };
  try {
    const dirs = config.reportsDir ? [config.reportsDir] : [];
    const transport =
      deps.transport ?? transportFor(config.tenant, (ms, reason) => log(`[${job.name}] waiting ${Math.round(ms / 1000)}s (${reason})`));
    const tenantKey = (transport as { label?: string }).label ?? config.tenant.baseUrl;
    const history = new History(join(dirname(config.file), 'history.json'));
    const sendWhen = job.sendWhen ?? (job.skipWhenEmpty ? 'rows' : 'always');
    let result: ReportResult;
    let extra: string[] = [];
    let headline: string | undefined;
    let send = true;
    let why = '';
    let def: { id: string; name: string };
    if (job.report === ALL_TENANTS_CHECK) {
      def = { id: ALL_TENANTS_CHECK, name: 'All tenants' };
      const registry = new TenantRegistry(dirname(config.file));
      log(`[${job.name}] checking ${registry.list().length} tenants`);
      const all = await checkAllTenants({
        registry,
        makeTransport: deps.tenantTransport ?? ((c) => transportFor(c, (ms, reason) => log(`[${job.name}] waiting ${Math.round(ms / 1000)}s (${reason})`))),
        loadReport: (id) => loadReport(id, dirs),
        settings: readCheckSettings(dirname(config.file)),
        only: readOverviewChecks(dirname(config.file)),
        history,
        acceptedFor: (k) => acceptedFor(dirname(config.file), k, deps.now?.()),
        now: deps.now?.(),
        onProgress: (m) => log(`[${job.name}] ${m}`),
      });
      const shown = readOverviewChecks(dirname(config.file));
      result = overviewTable(all, CHECKS.filter((c) => shown.includes(c.id)).map((c) => ({ id: c.id, label: c.label })), started);
      extra = overviewLines(all);
      headline = overviewHeadline(all);
      const attention = all.filter((t) => t.status !== 'ok' && t.status !== 'off');
      outcome.rows = attention.length;
      if (sendWhen === 'rows') [send, why] = [attention.length > 0, 'all tenants OK'];
      if (sendWhen === 'new') [send, why] = [all.some((t) => t.worse.length > 0 || (t.first && t.status !== 'ok' && t.status !== 'off') || (t.status === 'error' && !!t.error)), 'nothing new or worse in any tenant'];
      log(`[${job.name}] ${headline}`);
    } else if (job.report === INSTANT_CHECK) {
      def = { id: INSTANT_CHECK, name: 'Instant check' };
      log(`[${job.name}] running the instant check`);
      const previous = history.previousChecks(tenantKey);
      const checks = await runChecks({
        transport,
        loadReport: (id) => loadReport(id, dirs),
        settings: readCheckSettings(dirname(config.file)),
        people: readPeopleSettings(dirname(config.file)),
        accepted: acceptedFor(dirname(config.file), tenantKey, deps.now?.()),
        previous,
        now: deps.now?.(),
        onProgress: (m) => log(`[${job.name}] ${m}`),
      });
      history.recordChecks(tenantKey, checks);
      try {
        const point = await countIdentities(transport, deps.now?.());
        if (point) recordCount(dirname(config.file), tenantKey, point);
      } catch {
        /* the count is a nice-to-have for the forecast */
      }
      // Once a day, also keep a configuration snapshot for the change history.
      if (job.configSnapshot !== false) {
        try {
          const changes = new ChangeHistory(join(dirname(config.file), 'changes'));
          const at = deps.now?.() ?? new Date();
          if (!changes.list(tenantKey).includes(at.toISOString().slice(0, 10))) {
            changes.save(await takeSnapshot(transport, tenantKey, at));
            log(`[${job.name}] saved today's configuration snapshot`);
          }
        } catch (e) {
          log(`[${job.name}] note: no configuration snapshot (${(e as Error).message})`);
        }
      }
      result = checksTable(checks, started, tenantKey) as ReportResult;
      extra = checkLines(checks);
      headline = checksHeadline(checks);
      const attention = checks.filter((c) => c.status === 'warn' || c.status === 'bad' || c.status === 'error');
      outcome.rows = attention.length;
      if (sendWhen === 'rows') [send, why] = [attention.length > 0, 'all checks OK'];
      if (sendWhen === 'new') [send, why] = [checks.some((c) => gotWorse(c, previous[c.id]?.status)), 'nothing new or worse since the previous check'];
      log(`[${job.name}] ${headline}`);
    } else {
      const d = loadReport(job.report, dirs);
      def = d;
      log(`[${job.name}] running "${d.name}"${job.scope ? ' (restricted)' : ''}`);
      result = await runReport(d, {
        transport,
        params: job.params,
        scope: job.scope,
        now: deps.now?.(),
        onProgress: (m) => log(`[${job.name}] ${m}`),
      });
      outcome.rows = result.stats.rows;
      if (!job.scope) rememberSourceCounts(dirname(config.file), tenantKey, result, deps.now?.() ?? new Date());
      for (const w of result.warnings) log(`[${job.name}] note: ${w}`);
      const keys = result.rows.map((r) => r.slice(0, 3).map((c) => (c === null ? '' : String(c))).join(' | '));
      const before = history.jobMemory(tenantKey, job.name);
      const seen = new Set(before?.keys ?? []);
      const fresh = keys.filter((k) => !seen.has(k)).length;
      history.rememberJob(tenantKey, job.name, keys);
      if (before) extra = [`${fresh.toLocaleString('en-US')} new since the previous run (${before.at.replace('T', ' ').slice(0, 16)} UTC).`];
      if (sendWhen === 'rows') [send, why] = [result.stats.rows > 0, 'no rows'];
      if (sendWhen === 'new') [send, why] = [fresh > 0, 'nothing new since the previous run'];
    }
    if (!send) {
      outcome.skipped = why;
      outcome.ok = true;
      log(`[${job.name}] ${why}; nothing sent`);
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
          const subject = email.subject ?? (headline ? `${job.report === ALL_TENANTS_CHECK ? 'All tenants' : 'Instant check'}: ${headline} ({date})` : undefined);
          outcome.delivered.push(await sendEmail(mailer, config.email, { ...email, subject, to: email.to.length ? email.to : email.cc!, cc: email.to.length ? email.cc : [] }, result, job.formats, job.name, extra));
          audit(config, { job: job.name, report: def.id, rows: result.stats.rows, to: [...email.to, ...(email.cc ?? [])], formats: job.formats });
        }
      } catch (e) {
        failures.push(`email failed: ${(e as Error).message}`);
      }
    }
    if (job.webhook) {
      try {
        outcome.delivered.push(await sendWebhook(job.webhook, result, deps.fetch, extra, headline));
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
