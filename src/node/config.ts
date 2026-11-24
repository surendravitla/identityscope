import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { validateCondition } from '../core/conditions.js';
import type { Condition } from '../core/types.js';
import { FORMATS, type Format } from './write.js';

export interface EmailServer {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

export interface JobEmail {
  to: string[];
  cc?: string[];
  subject?: string;
  /** Rows shown in the email body. Default 0: the body has only counts, data stays in the attachment. */
  previewRows?: number;
  /** Shared mailboxes or lists that are not ISC identities but may receive this report. */
  allowUnverified?: string[];
  /** Check recipients against active ISC identities before sending. Default true. */
  verifyRecipients?: boolean;
}

export interface JobWebhook {
  url: string;
  kind: 'teams' | 'slack' | 'json';
}

export interface Job {
  name: string;
  report: string;
  schedule?: string;
  timezone?: string;
  params?: Record<string, unknown>;
  formats: Format[];
  skipWhenEmpty?: boolean;
  /**
   * When to send: always; only when there are rows (for the instant check: when a check needs
   * attention); or only when there are rows not sent before (instant check: a check got worse).
   */
  sendWhen?: 'always' | 'rows' | 'new';
  /** Instant check only: keep a daily configuration snapshot for the change history. Default true. */
  configSnapshot?: boolean;
  /** Restriction that always applies to this job's rows, e.g. one application owner's source. */
  scope?: Condition;
  email?: JobEmail;
  webhook?: JobWebhook;
}

export interface RunnerConfig {
  file: string;
  tenant: { baseUrl: string; clientId: string; clientSecret: string };
  reportsDir?: string;
  output: { dir: string; keepDays?: number };
  email?: EmailServer;
  timezone?: string;
  jobs: Job[];
  warnings: string[];
}

export class ConfigError extends Error {
  constructor(
    file: string,
    readonly problems: string[],
  ) {
    super(`Problems in ${file}:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Loads a runner configuration. Secrets are written as `env:NAME` and read
 * from the environment, so the file itself can be committed safely.
 */
export function loadConfig(file: string, env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  const path = resolve(file);
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ConfigError(path, [(e as Error).message]);
  }
  return parseConfig(raw, path, env);
}

export function parseConfig(raw: unknown, path: string, env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  const p: string[] = [];
  const warnings: string[] = [];
  if (raw === null || typeof raw !== 'object') throw new ConfigError(path, ['the file must contain an object']);
  const c = raw as Record<string, unknown>;
  const base = dirname(path);

  const value = (v: unknown, at: string, opts: { secret?: boolean; required?: boolean } = {}): string | undefined => {
    if (v === undefined || v === null || v === '') {
      if (opts.required) p.push(`${at}: required`);
      return undefined;
    }
    if (typeof v !== 'string' && typeof v !== 'number') {
      p.push(`${at}: must be text`);
      return undefined;
    }
    const s = String(v);
    const m = /^env:([A-Za-z_][A-Za-z0-9_]*)$/.exec(s);
    if (m) {
      const fromEnv = env[m[1]!];
      if (fromEnv === undefined || fromEnv === '') {
        if (opts.required) p.push(`${at}: environment variable ${m[1]} is not set`);
        return undefined;
      }
      return fromEnv;
    }
    if (opts.secret) warnings.push(`${at} is written in the file; use env:NAME so the secret is not stored in it.`);
    return s;
  };

  const t = (c['tenant'] ?? {}) as Record<string, unknown>;
  const tenant = {
    baseUrl: value(t['baseUrl'] ?? 'env:ISC_BASE_URL', 'tenant.baseUrl', { required: true }) ?? '',
    clientId: value(t['clientId'] ?? 'env:ISC_CLIENT_ID', 'tenant.clientId', { required: true }) ?? '',
    clientSecret: value(t['clientSecret'] ?? 'env:ISC_CLIENT_SECRET', 'tenant.clientSecret', { required: true, secret: true }) ?? '',
  };

  const o = (c['output'] ?? {}) as Record<string, unknown>;
  const output = {
    dir: resolve(base, typeof o['dir'] === 'string' ? o['dir'] : 'output'),
    keepDays: typeof o['keepDays'] === 'number' ? o['keepDays'] : undefined,
  };
  if (o['keepDays'] !== undefined && (typeof o['keepDays'] !== 'number' || o['keepDays'] < 1)) p.push('output.keepDays: must be a positive number');

  let email: EmailServer | undefined;
  if (c['email'] !== undefined) {
    const e = c['email'] as Record<string, unknown>;
    const port = Number(e['port'] ?? 587);
    email = {
      host: value(e['host'], 'email.host', { required: true }) ?? '',
      port,
      secure: e['secure'] === true || (e['secure'] === undefined && port === 465),
      user: value(e['user'], 'email.user'),
      password: value(e['password'], 'email.password', { secret: true }),
      from: value(e['from'], 'email.from', { required: true }) ?? '',
    };
    if (Number.isNaN(port)) p.push('email.port: must be a number');
  }

  const timezone = typeof c['timezone'] === 'string' ? c['timezone'] : undefined;
  if (timezone && !validTimezone(timezone)) p.push(`timezone: unknown time zone "${timezone}"`);

  const jobs: Job[] = [];
  if (!Array.isArray(c['jobs']) || c['jobs'].length === 0) p.push('jobs: at least one job is required');
  else {
    const names = new Set<string>();
    c['jobs'].forEach((j: Record<string, unknown>, i: number) => {
      const at = `jobs[${i}]`;
      if (!j || typeof j !== 'object') {
        p.push(`${at}: must be an object`);
        return;
      }
      const name = typeof j['name'] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(j['name']) ? j['name'] : undefined;
      if (!name) p.push(`${at}.name: required, letters, digits, dot, dash and underscore`);
      else if (names.has(name)) p.push(`${at}.name: "${name}" is used twice`);
      else names.add(name);
      if (typeof j['report'] !== 'string' || j['report'] === '') p.push(`${at}.report: required (a built-in report id or a file)`);
      const formats = (j['formats'] ?? ['xlsx']) as Format[];
      if (!Array.isArray(formats) || formats.length === 0 || formats.some((f) => !FORMATS.includes(f))) {
        p.push(`${at}.formats: choose from ${FORMATS.join(', ')}`);
      }
      const tz = typeof j['timezone'] === 'string' ? j['timezone'] : timezone;
      if (j['timezone'] !== undefined && (typeof j['timezone'] !== 'string' || !validTimezone(j['timezone']))) {
        p.push(`${at}.timezone: unknown time zone`);
      }
      if (j['schedule'] !== undefined && (typeof j['schedule'] !== 'string' || j['schedule'].trim().split(/\s+/).length < 5)) {
        p.push(`${at}.schedule: use a cron expression such as "0 8 * * 1" (Mondays 08:00)`);
      }
      if (j['scope'] !== undefined) p.push(...validateCondition(j['scope'], `${at}.scope`));
      if (j['configSnapshot'] !== undefined && typeof j['configSnapshot'] !== 'boolean') p.push(`${at}.configSnapshot: true or false`);
      if (j['sendWhen'] !== undefined && !['always', 'rows', 'new'].includes(j['sendWhen'] as string)) p.push(`${at}.sendWhen: always, rows or new`);
      if (j['params'] !== undefined && (typeof j['params'] !== 'object' || j['params'] === null)) p.push(`${at}.params: must be an object`);

      let jobEmail: JobEmail | undefined;
      if (j['email'] !== undefined) {
        const e = j['email'] as Record<string, unknown>;
        const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',').map((s) => s.trim()) : []);
        jobEmail = {
          to: list(e['to']).filter(Boolean),
          cc: list(e['cc']).filter(Boolean),
          subject: typeof e['subject'] === 'string' ? e['subject'] : undefined,
          previewRows: typeof e['previewRows'] === 'number' ? e['previewRows'] : 0,
          allowUnverified: list(e['allowUnverified']).filter(Boolean),
          verifyRecipients: e['verifyRecipients'] !== false,
        };
        if (jobEmail.to.length === 0) p.push(`${at}.email.to: at least one address`);
        for (const a of [...jobEmail.to, ...(jobEmail.cc ?? [])]) if (!/^[^\s@]+@[^\s@]+$/.test(a)) p.push(`${at}.email: "${a}" is not an email address`);
        if (!email) p.push(`${at}.email: add an "email" server section to send emails`);
      }
      let webhook: JobWebhook | undefined;
      if (j['webhook'] !== undefined) {
        const w = j['webhook'] as Record<string, unknown>;
        const url = value(w['url'], `${at}.webhook.url`, { required: true, secret: true });
        const kind = (w['kind'] ?? 'json') as JobWebhook['kind'];
        if (!['teams', 'slack', 'json'].includes(kind)) p.push(`${at}.webhook.kind: teams, slack or json`);
        if (url && !/^https:\/\//i.test(url)) p.push(`${at}.webhook.url: must be an https:// address`);
        if (url) webhook = { url, kind };
      }
      if (name) {
        jobs.push({
          name,
          report: String(j['report'] ?? ''),
          schedule: j['schedule'] as string | undefined,
          timezone: tz,
          params: (j['params'] as Record<string, unknown>) ?? {},
          formats,
          skipWhenEmpty: j['skipWhenEmpty'] === true,
          sendWhen: (j['sendWhen'] as Job['sendWhen']) ?? (j['skipWhenEmpty'] === true ? 'rows' : 'always'),
          ...(j['configSnapshot'] === false ? { configSnapshot: false } : {}),
          scope: j['scope'] as Condition | undefined,
          email: jobEmail,
          webhook,
        });
      }
    });
  }
  if (p.length > 0) throw new ConfigError(path, p);
  return {
    file: path,
    tenant,
    reportsDir: typeof c['reportsDir'] === 'string' ? resolve(base, c['reportsDir']) : undefined,
    output,
    email,
    timezone,
    jobs,
    warnings,
  };
}

function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
