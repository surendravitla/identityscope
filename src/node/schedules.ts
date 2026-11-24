import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { IS_EXE, IS_NODE_BUNDLE } from './runtime.js';
import { appHome } from './secrets.js';

/**
 * The schedules the screen manages live in ~/.identityscope/schedules.yaml, the
 * same format the "schedule" command reads, so they can also run on a server.
 */

export interface When {
  every: 'day' | 'week' | 'month';
  /** HH:MM, 24-hour, local time. */
  time: string;
  /** 0 = Sunday ... 6 = Saturday, for "week". */
  weekday?: number;
  /** 1-28, for "month". */
  day?: number;
}

export interface RawJob {
  name: string;
  report: string;
  schedule?: string;
  params?: Record<string, unknown>;
  formats?: string[];
  skipWhenEmpty?: boolean;
  sendWhen?: 'always' | 'rows' | 'new';
  email?: { to: string[]; cc?: string[]; subject?: string; allowUnverified?: string[] };
  webhook?: { url: string; kind: 'teams' | 'slack' | 'json' };
  scope?: unknown;
}

export interface RawConfig {
  tenant?: Record<string, string>;
  reportsDir?: string;
  output?: { dir?: string; keepDays?: number };
  email?: { host: string; port: number; secure?: boolean; user?: string; password?: string; from: string };
  timezone?: string;
  jobs: RawJob[];
}

export const SMTP_SECRET = 'ISC_REPORTS_SMTP_PASSWORD';
export const webhookSecret = (job: string) => `ISC_REPORTS_WEBHOOK_${job.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

export function schedulesPath(home = appHome()): string {
  return join(home, 'schedules.yaml');
}

export function readSchedules(home = appHome()): RawConfig {
  const p = schedulesPath(home);
  if (!existsSync(p)) return { reportsDir: './reports', output: { dir: './output', keepDays: 90 }, jobs: [] };
  const data = parseYaml(readFileSync(p, 'utf8')) as RawConfig | null;
  return { ...(data ?? {}), jobs: Array.isArray(data?.jobs) ? data!.jobs : [] };
}

export function writeSchedules(cfg: RawConfig, home = appHome()): void {
  mkdirSync(home, { recursive: true });
  const header = '# Managed by the identityscope screen (Schedules). Secrets are kept in secrets.json, not here.\n';
  writeFileSync(schedulesPath(home), header + stringifyYaml(cfg, { lineWidth: 0 }));
}

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function validateWhen(w: When): string[] {
  const p: string[] = [];
  if (!['day', 'week', 'month'].includes(w.every)) p.push('Choose daily, weekly or monthly.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(w.time)) p.push('Time must look like 08:00.');
  if (w.every === 'week' && !(Number.isInteger(w.weekday) && w.weekday! >= 0 && w.weekday! <= 6)) p.push('Choose a day of the week.');
  if (w.every === 'month' && !(Number.isInteger(w.day) && w.day! >= 1 && w.day! <= 28)) p.push('Day of the month must be 1 to 28.');
  return p;
}

export function whenToCron(w: When): string {
  const [h, m] = w.time.split(':').map(Number);
  if (w.every === 'week') return `${m} ${h} * * ${w.weekday}`;
  if (w.every === 'month') return `${m} ${h} ${w.day} * *`;
  return `${m} ${h} * * *`;
}

/** Reads back the simple patterns the screen writes; anything else is shown as a custom schedule. */
export function cronToWhen(cron: string | undefined): When | null {
  if (!cron) return null;
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [mi, ho, dom, mon, dow] = f as [string, string, string, string, string];
  if (!/^\d+$/.test(mi) || !/^\d+$/.test(ho) || mon !== '*') return null;
  const time = `${ho.padStart(2, '0')}:${mi.padStart(2, '0')}`;
  if (dom === '*' && dow === '*') return { every: 'day', time };
  if (dom === '*' && /^[0-6]$/.test(dow)) return { every: 'week', time, weekday: Number(dow) };
  if (/^\d+$/.test(dom) && dow === '*') return { every: 'month', time, day: Number(dom) };
  return null;
}

export function describeWhen(w: When | null, cron?: string): string {
  if (!w) return cron ? `custom (${cron})` : 'not scheduled';
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (w.every === 'day') return `Every day at ${w.time}`;
  if (w.every === 'week') return `Every ${names[w.weekday!]} at ${w.time}`;
  return `Monthly on day ${w.day} at ${w.time}`;
}

// ---------- Windows Task Scheduler ----------

export const taskName = (job: string) => `IdentityScope\\${job}`;

export interface TaskPlan {
  wrapperPath: string;
  wrapper: string;
  create: string[];
  remove: string[];
  query: string[];
}

/**
 * The scheduled task runs a small .cmd file (Task Scheduler limits the
 * command to 261 characters). The .cmd runs this job once and appends to a log.
 */
export function planTask(job: string, w: When, home = appHome(), node = process.execPath, cli: string | null = IS_EXE ? null : IS_NODE_BUNDLE ? resolve(process.argv[1]!) : fileURLToPath(new URL('./cli.js', import.meta.url))): TaskPlan {
  const wrapperPath = join(home, 'tasks', `${job}.cmd`);
  const log = join(home, 'logs', `${job}.log`);
  const wrapper = [
    '@echo off',
    `rem Runs the "${job}" report schedule. Created by the identityscope screen.`,
    `cd /d "${home}"`,
    `if not exist "${join(home, 'logs')}" mkdir "${join(home, 'logs')}"`,
    `"${node}"${cli ? ` "${cli}"` : ''} schedule "${schedulesPath(home)}" --once --job "${job}" >> "${log}" 2>&1`,
    '',
  ].join('\r\n');
  const sc = w.every === 'day' ? 'DAILY' : w.every === 'week' ? 'WEEKLY' : 'MONTHLY';
  const create = ['/Create', '/F', '/TN', taskName(job), '/TR', `"${wrapperPath}"`, '/SC', sc, '/ST', w.time];
  if (w.every === 'week') create.push('/D', DAYS[w.weekday!]!);
  if (w.every === 'month') create.push('/D', String(w.day));
  return { wrapperPath, wrapper, create, remove: ['/Delete', '/F', '/TN', taskName(job)], query: ['/Query', '/TN', taskName(job), '/FO', 'LIST'] };
}

export type Exec = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export const realExec: Exec = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 30_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });

export async function enableTask(job: string, w: When, exec: Exec = realExec, home = appHome()): Promise<void> {
  if (process.platform !== 'win32' && exec === realExec) throw new Error('Automatic runs from this screen use Windows Task Scheduler. On other systems, run "identityscope schedule" as a service.');
  const plan = planTask(job, w, home);
  mkdirSync(join(home, 'tasks'), { recursive: true });
  writeFileSync(plan.wrapperPath, plan.wrapper);
  const r = await exec('schtasks', plan.create);
  if (r.code !== 0) throw new Error(`Windows Task Scheduler refused: ${(r.stderr || r.stdout).trim()}`);
}

export async function disableTask(job: string, exec: Exec = realExec, home = appHome()): Promise<void> {
  if (process.platform !== 'win32' && exec === realExec) return;
  const plan = planTask(job, { every: 'day', time: '00:00' }, home);
  await exec('schtasks', plan.remove);
  if (existsSync(plan.wrapperPath)) unlinkSync(plan.wrapperPath);
}

/** null when the task does not exist; otherwise the next run time as Windows reports it. */
export async function queryTask(job: string, exec: Exec = realExec, home = appHome()): Promise<{ next: string } | null> {
  if (process.platform !== 'win32' && exec === realExec) return null;
  const r = await exec('schtasks', planTask(job, { every: 'day', time: '00:00' }, home).query);
  if (r.code !== 0) return null;
  const m = /Next Run Time:\s*(.+)/i.exec(r.stdout);
  return { next: m ? m[1]!.trim() : 'scheduled' };
}

export function readLogTail(job: string, home = appHome(), lines = 30): string {
  const p = join(home, 'logs', `${job}.log`);
  if (!existsSync(p)) return '';
  const all = readFileSync(p, 'utf8').split(/\r?\n/);
  return all.slice(-lines).join('\n');
}
