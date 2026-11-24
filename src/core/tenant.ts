/**
 * Tenant-wide views: Virtual Appliance clusters, workflows and their failed
 * runs, transforms and where they are used, overall counts, a source's
 * configuration (secrets hidden) and links into the ISC admin console. Read-only,
 * except the opt-in connector diagnostics at the end.
 */
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});


async function optional<T>(work: () => Promise<T>, fallback: T, notes: string[], what: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? `${what}: no permission with the current sign-in or token.` : `${what}: ${(e as Error).message}`);
    return fallback;
  }
}

async function all(t: Transport, path: string, query: Record<string, string> = {}, max = 20_000): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const x of pageList(t, path, query, { max })) out.push(x);
  return out;
}

// ---------------------------------------------------------------- VA clusters

export interface ClientHealth {
  id: string;
  name: string;
  status?: string;
  lastSeen?: string;
  sinceLastSeen?: string;
  version?: string;
  ip?: string;
  healthy: boolean;
}

export interface ClusterHealth {
  id: string;
  name: string;
  type?: string;
  status?: string;
  operational?: boolean;
  alert?: string;
  healthy: boolean;
  clients: ClientHealth[];
}

const NORMAL = (s: unknown) => s === undefined || s === null || s === 'NORMAL';

/** Clusters and their Virtual Appliances, with anything not NORMAL flagged. */
export async function clusterHealth(t: Transport): Promise<ClusterHealth[]> {
  const clusters = await all(t, '/managed-clusters/v1');
  const clients = await all(t, '/managed-clients/v1').catch(() => [] as Record<string, unknown>[]);
  return clusters
    .map((c) => {
      const mine = clients
        .filter((x) => x['clusterId'] === c['id'])
        .map((x) => ({
          id: String(x['id'] ?? x['clientId'] ?? ''),
          name: String(x['name'] ?? x['description'] ?? x['clientId'] ?? '?'),
          status: str(x['status']),
          lastSeen: str(x['lastSeen']),
          sinceLastSeen: str(x['sinceLastSeen']),
          version: str(x['vaVersion']),
          ip: str(x['ipAddress']),
          healthy: NORMAL(x['status']),
        }));
      const status = str(c['status']);
      return {
        id: String(c['id']),
        name: String(c['name'] ?? c['id']),
        type: str(c['type']),
        status,
        operational: typeof c['operational'] === 'boolean' ? (c['operational'] as boolean) : undefined,
        alert: str(c['alertKey']),
        healthy: NORMAL(status) && c['operational'] !== false && mine.every((m) => m.healthy),
        clients: mine,
      };
    })
    .sort((a, b) => Number(a.healthy) - Number(b.healthy) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- workflows

export interface WorkflowRun {
  workflow: string;
  id: string;
  status?: string;
  started?: string;
  closed?: string;
}

export interface WorkflowInfo {
  id: string;
  name: string;
  enabled: boolean;
  trigger?: string;
  owner?: string;
  executionCount?: number;
  failureCount?: number;
  lastRun?: WorkflowRun;
  failedRecently: number;
  runsRecently: number;
}

/** Workflows with their recent runs (enabled workflows only are asked for runs). */
export async function workflowsOverview(t: Transport, now = new Date(), days = 1): Promise<{ workflows: WorkflowInfo[]; failed: WorkflowRun[]; notes: string[] }> {
  const notes: string[] = [];
  const list = await all(t, '/workflows/v1');
  const from = now.getTime() - days * 86_400_000;
  const failed: WorkflowRun[] = [];
  const out: WorkflowInfo[] = [];
  for (const w of list) {
    const name = String(w['name'] ?? w['id']);
    const enabled = w['enabled'] === true;
    const info: WorkflowInfo = {
      id: String(w['id']),
      name,
      enabled,
      trigger: str(obj(w['trigger'])['type']) ?? str(obj(obj(w['trigger'])['attributes'])['id']),
      owner: str(obj(w['owner'])['name']),
      executionCount: typeof w['executionCount'] === 'number' ? (w['executionCount'] as number) : undefined,
      failureCount: typeof w['failureCount'] === 'number' ? (w['failureCount'] as number) : undefined,
      failedRecently: 0,
      runsRecently: 0,
    };
    if (enabled) {
      const runs = await optional(() => all(t, `/workflows/v1/${encodeURIComponent(info.id)}/executions`, {}, 250), [], notes, `Runs of ${name}`);
      const mapped = runs
        .map((r) => ({ workflow: name, id: String(r['id']), status: str(r['status']), started: str(r['startTime']), closed: str(r['closeTime']) }))
        .sort((a, b) => String(b.started ?? '').localeCompare(String(a.started ?? '')));
      info.lastRun = mapped[0];
      for (const r of mapped) {
        const at = Date.parse(r.started ?? '');
        if (!(at >= from)) continue;
        info.runsRecently++;
        if (/fail/i.test(r.status ?? '')) {
          info.failedRecently++;
          failed.push(r);
        }
      }
    }
    out.push(info);
  }
  out.sort((a, b) => b.failedRecently - a.failedRecently || Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
  failed.sort((a, b) => String(b.started ?? '').localeCompare(String(a.started ?? '')));
  return { workflows: out, failed, notes };
}

// ---------------------------------------------------------------- transforms

export interface TransformUse {
  id: string;
  name: string;
  type?: string;
  internal: boolean;
  usedByProfiles: string[];
  usedByTransforms: string[];
}

/** Names of saved transforms referenced anywhere inside a transform definition. */
export function referencedTransforms(def: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(def)) for (const x of def) referencedTransforms(x, out);
  else if (def && typeof def === 'object') {
    const o = def as Record<string, unknown>;
    if (o['type'] === 'reference') {
      const id = obj(o['attributes'])['id'];
      if (typeof id === 'string') out.add(id);
    }
    for (const v of Object.values(o)) referencedTransforms(v, out);
  }
  return out;
}

/** Transforms with the identity profiles and other transforms that use them. */
export async function transformsOverview(t: Transport): Promise<{ transforms: TransformUse[]; notes: string[] }> {
  const notes: string[] = [];
  const transforms = await all(t, '/transforms/v1');
  const profiles = await optional(() => all(t, '/identity-profiles/v1'), [], notes, 'Identity profiles');
  const byName = new Map<string, TransformUse>();
  for (const x of transforms) {
    const name = String(x['name'] ?? x['id']);
    byName.set(name, { id: String(x['id']), name, type: str(x['type']), internal: x['internal'] === true, usedByProfiles: [], usedByTransforms: [] });
  }
  for (const p of profiles) {
    for (const ref of referencedTransforms(p['identityAttributeConfig'])) byName.get(ref)?.usedByProfiles.push(String(p['name']));
  }
  for (const x of transforms) {
    const name = String(x['name'] ?? x['id']);
    for (const ref of referencedTransforms(x['attributes'])) if (ref !== name) byName.get(ref)?.usedByTransforms.push(name);
  }
  const out = [...byName.values()].map((u) => ({ ...u, usedByProfiles: [...new Set(u.usedByProfiles)].sort(), usedByTransforms: [...new Set(u.usedByTransforms)].sort() }));
  out.sort((a, b) => Number(a.usedByProfiles.length + a.usedByTransforms.length > 0) - Number(b.usedByProfiles.length + b.usedByTransforms.length > 0) || a.name.localeCompare(b.name));
  if (out.length) notes.push('Transforms can also be used in provisioning policies, source settings and rules, which are not checked here. "Not referenced" means: not used by an identity profile or another transform.');
  return { transforms: out, notes };
}

// ---------------------------------------------------------------- overview

export interface TenantCounts {
  label: string;
  count: number | null;
}

async function listTotal(t: Transport, path: string, query: Record<string, string> = {}): Promise<number> {
  const res = await t.request({ method: 'GET', path, query: { ...query, limit: 1, offset: 0, count: true } });
  const n = Number(res.headers['x-total-count']);
  if (Number.isFinite(n)) return n;
  return (await all(t, path, query)).length;
}

async function searchTotal(t: Transport, index: string, query = '*'): Promise<number> {
  const res = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query }, queryResultFilter: { includes: ['id'] }, sort: ['id'] } });
  const n = Number(res.headers['x-total-count']);
  if (!Number.isFinite(n)) throw new Error('ISC did not return a total');
  return n;
}

/** The size of the tenant at a glance. Each number is read on its own; a missing permission leaves a gap. */
export async function tenantOverview(t: Transport): Promise<{ counts: TenantCounts[]; notes: string[] }> {
  const notes: string[] = [];
  const items: [string, () => Promise<number>][] = [
    ['Identities', () => searchTotal(t, 'identities')],
    ['Active identities', () => searchTotal(t, 'identities', 'inactive:false')],
    ['Accounts', () => listTotal(t, '/accounts/v1')],
    ['Uncorrelated accounts', () => listTotal(t, '/accounts/v1', { filters: 'uncorrelated eq true' })],
    ['Sources', () => listTotal(t, '/sources/v1')],
    ['Entitlements', () => listTotal(t, '/entitlements/v1')],
    ['Roles', () => searchTotal(t, 'roles')],
    ['Access profiles', () => searchTotal(t, 'accessprofiles')],
    ['Identity profiles', () => listTotal(t, '/identity-profiles/v1')],
    ['Transforms', () => listTotal(t, '/transforms/v1')],
    ['Workflows', () => listTotal(t, '/workflows/v1')],
    ['VA clusters', () => listTotal(t, '/managed-clusters/v1')],
  ];
  const counts: TenantCounts[] = [];
  for (const [label, work] of items) counts.push({ label, count: await optional(work, null, notes, label) });
  return { counts, notes };
}

// ---------------------------------------------------------------- source configuration

const SECRET_KEY = /pass(word|phrase)?|secret|token|private|credential|apikey|api_key|clientcert|keystore|pfx|sas|signature|^key$|encrypt/i;

/** A copy with every value under a secret-looking key replaced. */
export function redactSecrets(v: unknown, key = ''): unknown {
  if (SECRET_KEY.test(key) && v !== null && v !== undefined && typeof v !== 'object' && v !== '') return '•••• (hidden)';
  if (Array.isArray(v)) return v.map((x) => redactSecrets(x));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = redactSecrets(x, k);
    return out;
  }
  if (typeof v === 'string' && /^\(?[A-Za-z0-9+/=]{0,8}\)?(%%|##)?[A-Za-z0-9+/=]{40,}$/.test(v) && /encrypt|%%|##/i.test(v)) return '•••• (hidden)';
  return v;
}

export async function sourceConfiguration(t: Transport, id: string): Promise<unknown> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Invalid source ID');
  const res = await t.request({ method: 'GET', path: `/sources/v1/${id}` });
  return redactSecrets(res.data);
}

/** The admin console of an API address: https://acme.api.identitynow.com -> https://acme.identitynow.com */
export function consoleUrl(apiBase: string): string | null {
  try {
    const u = new URL(apiBase);
    if (!/\.api\./.test(u.hostname)) return null;
    return `https://${u.hostname.replace('.api.', '.')}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- diagnostics (opt-in)

export type DiagnosticAction = 'test' | 'ping' | 'peek';

export async function sourceDiagnostic(t: Transport, id: string, action: DiagnosticAction, opts: { objectType?: string; maxCount?: number } = {}): Promise<unknown> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Invalid source ID');
  const path = `/sources/v1/${id}/connector/${action === 'test' ? 'check-connection' : action === 'ping' ? 'ping-cluster' : 'peek-resource-objects'}`;
  const body = action === 'peek' ? { objectType: /^[A-Za-z_][\w-]{0,40}$/.test(opts.objectType ?? '') ? opts.objectType : 'account', maxCount: Math.min(Math.max(1, Math.floor(opts.maxCount ?? 10)), 25) } : undefined;
  const res = await t.request({ method: 'POST', path, body, diagnostic: true });
  return action === 'peek' ? redactSecrets(res.data) : res.data;
}

