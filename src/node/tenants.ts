/**
 * Partner multi-tenant overview: a list of customer tenants with their own
 * read-only credentials, and the instant check run across all of them.
 *
 * - The list (tenants.json) holds names, addresses and client IDs only.
 * - Each tenant's client secret is kept in the owner-only secrets file under
 *   its own name (ISC_TENANT_<ID>_SECRET) and never reaches the screen.
 * - Every tenant gets its own connection with the same read-only allow-list,
 *   its own history, and its results are never mixed with another tenant's.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checksHeadline, gotWorse, runChecks, statusText, worstStatus, type CheckResult, type CheckSetting, type CheckStatus } from '../core/checks.js';
import { ownTokenExpiry } from '../core/credentials.js';
import { normalizeBaseUrl } from '../core/http-transport.js';
import { tableResult } from '../core/roles.js';
import type { Transport } from '../core/transport.js';
import type { Cell, ReportDefinition, ReportResult } from '../core/types.js';
import type { History } from './history.js';
import { readSecrets, writeSecrets } from './secrets.js';

export interface TenantEntry {
  id: string;
  /** The customer's name, as the partner calls it. */
  name: string;
  baseUrl: string;
  clientId: string;
  notes?: string;
  added: string;
}

export interface TenantCredentials {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

const ID = /^[A-Z0-9]{8}$/;
const MAX_TENANTS = 500;
const secretName = (id: string) => `ISC_TENANT_${id}_SECRET`;

/**
 * Tenants added without "save on this computer": kept in memory only, until the program closes.
 * Nothing about them is written to disk, not the name, the address, the client ID or the secret.
 */
const sessionOnly = new Map<string, Map<string, { entry: TenantEntry; secret: string }>>();

export class TenantRegistry {
  private readonly file: string;
  private get session(): Map<string, { entry: TenantEntry; secret: string }> {
    let m = sessionOnly.get(this.home);
    if (!m) sessionOnly.set(this.home, (m = new Map()));
    return m;
  }

  constructor(private readonly home: string) {
    this.file = join(home, 'tenants.json');
  }

  list(): TenantEntry[] {
    return [...this.saved(), ...[...this.session.values()].map((x) => x.entry)];
  }

  /** Whether the tenant and its secret are stored on this computer (false: this session only). */
  isSaved(id: string): boolean {
    return !this.session.has(id);
  }

  private saved(): TenantEntry[] {
    if (!existsSync(this.file)) return [];
    try {
      const d = JSON.parse(readFileSync(this.file, 'utf8')) as { tenants?: TenantEntry[] };
      return (d.tenants ?? []).filter((t) => t && ID.test(t.id) && typeof t.name === 'string' && typeof t.baseUrl === 'string');
    } catch {
      return [];
    }
  }

  get(id: string): TenantEntry | undefined {
    return this.list().find((t) => t.id === id);
  }

  /** Whether a secret is saved for this tenant (the secret itself is never returned). */
  hasSecret(id: string): boolean {
    return this.session.has(id) || Boolean(readSecrets(this.home)[secretName(id)]);
  }

  credentials(id: string): TenantCredentials | undefined {
    const t = this.get(id);
    const secret = this.session.get(id)?.secret ?? readSecrets(this.home)[secretName(id)];
    return t && secret ? { baseUrl: t.baseUrl, clientId: t.clientId, clientSecret: secret } : undefined;
  }

  /** `save: true` stores the tenant and its secret on this computer; otherwise it lives in memory until the program closes. */
  add(input: { name: string; baseUrl: string; clientId: string; clientSecret: string; notes?: string; save?: boolean }, now = new Date()): TenantEntry {
    const list = this.list();
    if (list.length >= MAX_TENANTS) throw new Error(`At most ${MAX_TENANTS} tenants.`);
    const { save, ...fields } = input;
    const entry = validate({ ...fields, id: newId(list), added: now.toISOString() });
    if (!input.clientSecret) throw new Error('Enter the client secret.');
    if (list.some((t) => t.baseUrl === entry.baseUrl)) throw new Error('This tenant is already in the list.');
    if (save !== true) {
      this.session.set(entry.id, { entry, secret: input.clientSecret });
      return entry;
    }
    writeSecrets({ [secretName(entry.id)]: input.clientSecret }, this.home);
    this.save([...this.saved(), entry]);
    return entry;
  }

  update(id: string, input: { name?: string; baseUrl?: string; clientId?: string; clientSecret?: string; notes?: string; save?: boolean }): TenantEntry {
    const all = this.list();
    const before = all.find((t) => t.id === id);
    if (!before) throw new Error('Unknown tenant.');
    const { save, ...fields } = input;
    const entry = validate({ ...before, ...strip(fields) });
    if (all.some((t) => t.id !== id && t.baseUrl === entry.baseUrl)) throw new Error('Another entry already uses this tenant.');
    const wasSaved = this.isSaved(id);
    const secret = input.clientSecret || this.credentials(id)?.clientSecret || '';
    const toDisk = save === undefined ? wasSaved : save;
    if (toDisk) {
      if (!secret) throw new Error('Enter the client secret.');
      if (input.clientSecret || !wasSaved) writeSecrets({ [secretName(id)]: secret }, this.home);
      this.session.delete(id);
      this.save([...this.saved().filter((t) => t.id !== id), entry]);
    } else {
      if (wasSaved) {
        // Taken off the computer: the list entry and the secret are removed from disk.
        writeSecrets({ [secretName(id)]: undefined }, this.home);
        this.save(this.saved().filter((t) => t.id !== id));
      }
      if (secret) this.session.set(id, { entry, secret });
      else this.session.delete(id);
    }
    return entry;
  }

  remove(id: string): boolean {
    if (this.session.delete(id)) return true;
    const list = this.saved();
    const left = list.filter((t) => t.id !== id);
    if (left.length === list.length) return false;
    writeSecrets({ [secretName(id)]: undefined }, this.home);
    this.save(left);
    return true;
  }

  private save(list: TenantEntry[]): void {
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, tenants: list }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* not supported on every file system */
    }
  }
}

function strip<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== 'clientSecret')) as Partial<T>;
}

function newId(list: TenantEntry[]): string {
  for (;;) {
    const id = randomBytes(5).toString('hex').toUpperCase().slice(0, 8);
    if (!list.some((t) => t.id === id)) return id;
  }
}

function validate(t: TenantEntry & { clientSecret?: string }): TenantEntry {
  let name = String(t.name ?? '').trim();
  if (name.length > 80) throw new Error('The name can be up to 80 characters.');
  const clientId = String(t.clientId ?? '').trim();
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(clientId)) throw new Error('Enter the client ID.');
  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(String(t.baseUrl ?? ''));
    const u = new URL(baseUrl);
    if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error();
    baseUrl = u.origin;
  } catch {
    throw new Error('Enter the tenant, for example acme or https://acme.api.identitynow.com.');
  }
  // No name given: the tenant's own name from its address (acme-sb for https://acme-sb.api.identitynow.com).
  if (!name) name = new URL(baseUrl).hostname.split('.')[0] ?? 'tenant';
  const notes = t.notes === undefined ? undefined : String(t.notes).trim().slice(0, 500) || undefined;
  return { id: t.id, name, baseUrl, clientId, notes, added: t.added };
}

// ------------------------------------------------------------ checking all tenants

export interface TenantCheck {
  id: string;
  name: string;
  tenant: string;
  status: CheckStatus;
  headline: string;
  results: Omit<CheckResult, 'rows' | 'allRows' | 'allLaterRows' | 'retry' | 'keys' | 'rowKeys' | 'columns' | 'newItems'>[];
  /** Checks that are new or worse since this tenant's previous check. */
  worse: string[];
  /** No earlier check of this tenant on this computer. */
  first: boolean;
  /** When the token IdentityScope uses for this tenant expires (null: never; absent: unknown). */
  token?: { expires: string | null; daysToExpiry: number | null };
  error?: string;
  checked: string;
  durationMs: number;
}

export async function checkAllTenants(o: {
  registry: TenantRegistry;
  makeTransport: (c: TenantCredentials) => Transport;
  loadReport: (id: string) => ReportDefinition;
  settings?: Record<string, CheckSetting>;
  history?: History;
  /** Accepted exceptions in force for a tenant (by host). */
  acceptedFor?: (tenant: string) => Record<string, string[]>;
  only?: string[];
  ids?: string[];
  concurrency?: number;
  now?: Date;
  onProgress?: (m: string) => void;
}): Promise<TenantCheck[]> {
  const tenants = o.registry.list().filter((t) => !o.ids || o.ids.includes(t.id));
  const out: TenantCheck[] = new Array(tenants.length);
  let next = 0;
  let done = 0;
  // One line that says where every tenant is, from the first second on.
  const where = new Map<string, string>(tenants.map((t) => [t.name, 'waiting']));
  const counts = new Map<string, string>();
  const tell = () => o.onProgress?.(`${done} of ${tenants.length} tenants done · ${[...where.entries()].map(([n, w]) => `${n}: ${w}`).join(' · ')}`);
  tell();
  const work = async () => {
    for (;;) {
      const i = next++;
      if (i >= tenants.length) return;
      const t = tenants[i]!;
      const started = Date.now();
      const key = new URL(t.baseUrl).host;
      const base: Omit<TenantCheck, 'status' | 'headline' | 'results' | 'worse' | 'first'> = { id: t.id, name: t.name, tenant: key, checked: (o.now ?? new Date()).toISOString(), durationMs: 0 };
      try {
        const creds = o.registry.credentials(t.id);
        if (!creds) throw new Error('No client secret saved for this tenant.');
        where.set(t.name, 'signing in');
        tell();
        const previous = o.history?.previousChecks(key) ?? {};
        const transport = o.makeTransport(creds);
        try {
          await transport.request({ method: 'GET', path: '/sources/v1', query: { limit: 1 } });
        } catch (e) {
          if ((e as { status?: number }).status !== 403) throw e;
        }
        let token: TenantCheck['token'];
        try {
          const mine = await ownTokenExpiry(transport, creds.clientId, o.now ?? new Date());
          if (mine) token = { expires: mine.expires, daysToExpiry: mine.daysToExpiry };
        } catch {
          /* not every token may read its own record */
        }
        const results = await runChecks({ transport, loadReport: o.loadReport, settings: o.settings, previous, only: o.only, now: o.now, concurrency: 2, accepted: o.acceptedFor?.(key), onProgress: (m) => {
          const p = /^Checked (\d+) of (\d+)/.exec(m);
          const c = /^Checking: (.*)$/.exec(m);
          if (p) counts.set(t.name, `${p[1]} of ${p[2]} checks`);
          where.set(t.name, `${counts.get(t.name) ?? 'starting'}${c ? `, now ${c[1]}` : ''}`);
          tell();
        } });
        o.history?.recordChecks(key, results);
        o.history?.save(); // keep each tenant's result as soon as it is done
        out[i] = {
          ...base,
          status: worstStatus(results),
          headline: checksHeadline(results),
          results: results.map(({ rows: _r, allRows: _a, allLaterRows: _l, retry: _rt, keys: _k, rowKeys: _rk, columns: _c, newItems: _n, ...r }) => r),
          worse: Object.keys(previous).length ? results.filter((r) => gotWorse(r, previous[r.id]?.status)).map((r) => r.id) : [],
          first: Object.keys(previous).length === 0,
          token,
          durationMs: Date.now() - started,
        };
      } catch (e) {
        const st = (e as { status?: number }).status;
        const msg = st === 401 ? 'Sign-in failed: check the client ID and secret, or whether the token expired.' : st === 403 ? 'No permission with this token.' : (e as Error).message.split('\n')[0]!;
        out[i] = { ...base, status: 'error', headline: msg, results: [], worse: [], first: false, error: msg, durationMs: Date.now() - started };
      }
      done++;
      where.set(t.name, out[i]?.status === 'error' ? 'failed' : 'done');
      tell();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 3, tenants.length)) }, work));
  o.history?.save();
  const order: Record<CheckStatus, number> = { error: 0, bad: 1, warn: 2, ok: 3, off: 4 };
  return out.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
}

/** The last known results of every tenant, from history, without calling ISC. */
export function lastKnown(registry: TenantRegistry, history: History): { id: string; status: Record<string, CheckStatus | undefined>; values: Record<string, number | null> }[] {
  return registry.list().map((t) => {
    const prev = history.previousChecks(new URL(t.baseUrl).host);
    return {
      id: t.id,
      status: Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, v.status])),
      values: Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, v.value])),
    };
  });
}

export function overviewTable(results: TenantCheck[], checkIds: { id: string; label: string }[], started: number): ReportResult {
  const columns = ['Name', 'Tenant', 'Overall', ...checkIds.map((c) => c.label)];
  const rows: Cell[][] = results.map((t) => [
    t.name,
    t.tenant,
    t.error ? `Could not check: ${t.error}` : statusText(t.status),
    ...checkIds.map((c) => {
      const r = t.results.find((x) => x.id === c.id);
      if (!r || r.status === 'off') return null;
      return r.status === 'error' ? 'error' : r.value ?? null;
    }),
  ]);
  return tableResult('All tenants: instant check', columns, rows, started, []);
}

/** One line per tenant that needs attention, for email and chat (counts and statuses only). */
export function overviewLines(results: TenantCheck[]): string[] {
  return results
    .filter((t) => (t.status !== 'ok' && t.status !== 'off') || tokenSoon(t))
    .map((t) => `${t.name}: ${t.error ? `could not check (${t.error})` : t.headline}${t.worse.length ? ` (new or worse: ${t.worse.length})` : t.first ? ' (first check)' : ''}${tokenSoon(t) ? `; IdentityScope's token for this tenant ${tokenWords(t.token!.daysToExpiry!)}` : ''}`);
}

/** IdentityScope's own token for the tenant expires within two weeks (or has expired). */
export const tokenSoon = (t: TenantCheck) => t.token?.daysToExpiry !== undefined && t.token.daysToExpiry !== null && t.token.daysToExpiry <= 14;
const tokenWords = (d: number) => (d < 0 ? `expired ${-d} days ago` : d === 0 ? 'expires today' : `expires in ${d} day${d === 1 ? '' : 's'}`);

export function overviewHeadline(results: TenantCheck[]): string {
  const bad = results.filter((t) => t.status === 'bad' || t.status === 'error').length;
  const warn = results.filter((t) => t.status === 'warn').length;
  if (!results.length) return 'No tenants in the list';
  if (!bad && !warn) return `All ${results.length} tenants OK`;
  return [bad ? `${bad} with problems` : '', warn ? `${warn} to look at` : ''].filter(Boolean).join(', ') + ` (of ${results.length} tenants)`;
}
