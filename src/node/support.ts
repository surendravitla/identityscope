/**
 * A support file: what someone helping you needs to see (versions, settings,
 * schedules, recent errors and log lines), with secrets, names, email
 * addresses, tenant addresses and IDs removed. It is built on this computer
 * and only downloaded; nothing is sent anywhere.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, platform, release } from 'node:os';
import { join } from 'node:path';
import { secretsStatus } from './secrets.js';
import { TenantRegistry } from './tenants.js';

/** Removes anything that could identify a person, a company or a credential. */
export function redact(text: string, extraHosts: string[] = []): string {
  let t = text;
  for (const h of extraHosts.filter(Boolean).sort((a, b) => b.length - a.length)) t = t.split(h).join('<tenant>');
  const home = homedir();
  if (home && home.length > 3) t = t.split(home).join('~');
  return t
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 <redacted>')
    .replace(/\b(client_secret|secret|password|token|access_token|refresh_token|apikey|api_key)(["'\s:=]+)[^\s"',&}]+/gi, '$1$2<redacted>')
    .replace(/https?:\/\/[^\s"'<>]+/gi, (u) => {
      try {
        const x = new URL(u);
        return `${x.protocol}//<host>${x.pathname.replace(/[0-9a-f]{16,}/gi, '<id>')}`;
      } catch {
        return '<url>';
      }
    })
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\b[a-z0-9-]+\.(api\.)?identitynow(-demo)?\.com\b/gi, '<tenant>')
    .replace(/\b[a-z0-9-]+\.api\.[a-z0-9.-]+\b/gi, '<tenant>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[0-9a-f]{24,}\b/gi, '<id>')
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '<redacted>')
    .replace(/([A-Za-z]:\\Users\\)[^\\\s"]+/g, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^/\s"]+/g, '$1<user>');
}

function tail(file: string, lines: number): string[] {
  try {
    const all = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
    return all.slice(-lines);
  } catch {
    return [];
  }
}

export interface SupportInput {
  home: string;
  version: string;
  edition: string;
  connected: boolean;
  signedIn: boolean;
  apiCalls: number;
  tenantHosts: string[];
  recentErrors: string[];
  now?: Date;
}

export function supportFile(o: SupportInput): string {
  const now = o.now ?? new Date();
  const hosts = [...o.tenantHosts];
  const out: string[] = [];
  const add = (...l: string[]) => out.push(...l);
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(readFileSync(join(o.home, 'settings.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    /* none */
  }
  const registry = new TenantRegistry(o.home);
  for (const t of registry.list()) hosts.push(new URL(t.baseUrl).host);
  const signIn = (settings['signIn'] ?? {}) as { baseUrl?: string };
  if (signIn.baseUrl) hosts.push(signIn.baseUrl.replace(/^https?:\/\//, ''));

  add('IdentityScope support file', '==========================', '');
  add('Everything below was produced on this computer. Secrets, names, email addresses, tenant addresses', 'and IDs are removed. Read it before you send it.', '');
  add(`Produced:        ${now.toISOString()}`);
  add(`Version:         ${o.version} (${o.edition})`);
  add(`Node.js:         ${process.version}`);
  add(`System:          ${platform()} ${release()}`);
  add(`Connected:       ${o.connected ? (o.signedIn ? 'yes, signed in with SailPoint' : 'yes, with a token') : 'no'}`);
  add(`API calls so far: ${o.apiCalls}`, '');

  const sec = secretsStatus(o.home);
  add('Saved secrets', '-------------', `Count: ${sec.count}`, `Protection: ${sec.protection}`);
  if (sec.problem) add(`Problem: ${redact(sec.problem, hosts)}`);
  add('');

  add('Settings', '--------');
  const checks = (settings['checks'] ?? {}) as Record<string, unknown>;
  add(`Instant check limits changed: ${Object.keys(checks).length ? Object.keys(checks).join(', ') : 'none'}`);
  add(`Diagnostics: ${settings['diagnostics'] === true ? 'on' : 'off'}`);
  add(`Sign in with SailPoint set up: ${signIn.baseUrl ? 'yes' : 'no'}`);
  const reclaim = (settings['reclaim'] ?? {}) as { sources?: Record<string, unknown>; dormantDays?: number };
  add(`License reclaim: ${Object.keys(reclaim.sources ?? {}).length} source(s) set, dormant after ${reclaim.dormantDays ?? 90} days`);
  add(`Separation of duties rules: ${Array.isArray(settings['sod']) ? (settings['sod'] as unknown[]).length : 0}`);
  add(`Partner overview tenants: ${registry.list().length} (${registry.list().filter((t) => registry.hasSecret(t.id)).length} with a saved secret)`, '');

  add('Schedules', '---------');
  const sched = join(o.home, 'schedules.yaml');
  if (existsSync(sched)) {
    const text = readFileSync(sched, 'utf8');
    const jobs = text.split(/\n\s*-\s+name:\s*/).slice(1);
    add(`Jobs: ${jobs.length}`);
    for (const j of jobs) {
      const name = j.split('\n')[0]!.trim();
      const report = /report:\s*"?([^"\n]+)"?/.exec(j)?.[1]?.trim() ?? '?';
      const sendWhen = /sendWhen:\s*(\S+)/.exec(j)?.[1] ?? 'always';
      const delivery = [/\bemail:/.test(j) ? 'email' : '', /\bwebhook:/.test(j) ? 'webhook' : ''].filter(Boolean).join(' + ') || 'files only';
      add(`- ${redact(name, hosts)}: ${redact(report, hosts)}, send ${sendWhen}, ${delivery}`);
    }
  } else add('None.');
  add('');

  add('Recent errors on the screen', '---------------------------');
  if (o.recentErrors.length) for (const e of o.recentErrors.slice(-20)) add(`- ${redact(e, hosts).split('\n')[0]}`);
  else add('None.');
  add('');

  add('Recent log lines', '----------------');
  const logs = join(o.home, 'logs');
  if (existsSync(logs)) {
    const files = readdirSync(logs)
      .filter((f) => f.endsWith('.log'))
      .map((f) => ({ f, at: statSync(join(logs, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 5);
    for (const { f } of files) {
      add(`[${redact(f, hosts)}]`);
      for (const l of tail(join(logs, f), 40)) add(redact(l, hosts));
      add('');
    }
  } else add('No log files.', '');
  return out.join('\r\n');
}
