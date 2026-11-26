/**
 * Credential map: where each client ID, user name and endpoint is used across
 * workflows and sources, so a rotation or a promotion to production has a
 * checklist. Secret values are never read or kept: only whether a secret
 * field is filled in.
 */
import { pageList, type Transport } from '../transport.js';

export interface CredentialUse {
  where: 'Workflow' | 'Source';
  object: string;
  objectEnabled?: boolean;
  step?: string;
  actionId?: string;
  version?: number | null;
  /** Host of the endpoint (e.g. acme.service-now.com). */
  target: string;
  url?: string;
  authType?: string;
  clientId?: string;
  user?: string;
  hasSecret: boolean;
  /** The step reads its credential from SailPoint Parameter Storage. */
  parameterStorage: boolean;
  flags: string[];
}

export interface CredentialMap {
  uses: CredentialUse[];
  groups: { key: string; target: string; clientId?: string; user?: string; uses: number; workflows: number; sources: number; inline: number }[];
  totals: { workflowSteps: number; sources: number; inline: number; parameterStorage: number; otherTenant: number; thisTenantByName: number };
  tenantHost: string;
  notes: string[];
}

const SECRET = /secret|password|passwd|pwd|token(?!url)|apikey|api_key|privatekey|private_key|credential(?!location)/i;
const CLIENT = /^(oauthclientid|clientid|client_id|oauth_client_id|appid|applicationid)$/i;
const USER = /^(basicauthusername|username|user|user_name|userid|login|serviceaccount|adminuser|admin)$/i;
const URL_KEY = /url|uri|host|endpoint|instance|baseurl|server/i;
const PARAM = /parameter|credentialid|connectionid/i;

const hostOf = (u: string) => {
  try {
    return new URL(u.includes('://') ? u : `https://${u}`).host.toLowerCase();
  } catch {
    return '';
  }
};
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Finds credential-related fields in one attributes object (flat, including nested objects). */
function scan(attrs: Record<string, unknown>): { url?: string; clientId?: string; user?: string; authType?: string; hasSecret: boolean; param: boolean } {
  const out = { url: undefined as string | undefined, clientId: undefined as string | undefined, user: undefined as string | undefined, authType: undefined as string | undefined, hasSecret: false, param: false };
  const walk = (o: Record<string, unknown>, depth: number) => {
    for (const [k, v] of Object.entries(o)) {
      const key = k.replace(/\.\$$/, '');
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 3) {
        if (PARAM.test(key)) out.param = true;
        walk(v as Record<string, unknown>, depth + 1);
        continue;
      }
      if (PARAM.test(key) && v) out.param = true;
      if (SECRET.test(key)) {
        if (v !== null && v !== undefined && v !== '') out.hasSecret = true;
        continue; // the value itself is never kept
      }
      const s = str(v);
      if (!s) continue;
      if (CLIENT.test(key)) out.clientId ??= s;
      else if (USER.test(key)) out.user ??= s;
      else if (/authenticationtype|authtype|auth_type/i.test(key)) out.authType ??= s;
      else if (URL_KEY.test(key) && /^(https?:\/\/|[\w-]+(\.[\w-]+)+)/i.test(s) && !/tokenurl/i.test(key)) out.url ??= s;
      else if (/tokenurl/i.test(key)) out.url ??= s;
    }
  };
  walk(attrs, 0);
  return out;
}

function tenantFlags(url: string | undefined, tenantHost: string): string[] {
  if (!url) return [];
  const h = hostOf(url);
  const m = /^([\w-]+?)(?:\.api)?\.(identitynow(?:-demo)?\.com)$/.exec(h);
  if (!m) return [];
  const mine = /^([\w-]+?)(?:\.api)?\.identitynow/.exec(tenantHost)?.[1];
  if (mine && m[1] !== mine) return [`Calls another ISC tenant (${m[1]})`];
  return ['Calls this ISC tenant by name (breaks when promoted to another tenant)'];
}

export function credentialMapFrom(workflows: Record<string, unknown>[], sources: Record<string, unknown>[], tenantHost: string): CredentialMap {
  const uses: CredentialUse[] = [];
  for (const w of workflows) {
    const def = (w['definition'] ?? {}) as { steps?: Record<string, Record<string, unknown>> };
    const walk = (steps: Record<string, Record<string, unknown>> | undefined) => {
      for (const [stepName, s] of Object.entries(steps ?? {})) {
        const attrs = (s['attributes'] ?? {}) as Record<string, unknown>;
        const inner = attrs['steps'];
        if (inner && typeof inner === 'object') walk(inner as Record<string, Record<string, unknown>>);
        const f = scan(attrs);
        if (!f.url && !f.clientId && !f.user && !f.hasSecret && !f.param) continue;
        const actionId = String(s['actionId'] ?? '');
        const version = typeof s['versionNumber'] === 'number' ? (s['versionNumber'] as number) : null;
        const flags: string[] = [];
        if (f.hasSecret && !f.param) flags.push('Secret typed into the step');
        if (!f.param && /sp:http/.test(actionId) && (version ?? 1) < 3) flags.push('HTTP Request older than v3: cannot use Parameter Storage until rebuilt');
        if (!f.param && /servicenow/i.test(actionId) && (version ?? 1) < 2) flags.push('ServiceNow action v1: cannot use Parameter Storage until rebuilt');
        flags.push(...tenantFlags(f.url, tenantHost));
        uses.push({ where: 'Workflow', object: String(w['name'] ?? w['id']), objectEnabled: w['enabled'] !== false, step: stepName, actionId, version, target: f.url ? hostOf(f.url) : '(no endpoint)', url: f.url, authType: f.authType, clientId: f.clientId, user: f.user, hasSecret: f.hasSecret, parameterStorage: f.param, flags });
      }
    };
    walk(def.steps);
  }
  for (const s of sources) {
    const ca = (s['connectorAttributes'] ?? {}) as Record<string, unknown>;
    const f = scan(ca);
    if (!f.url && !f.clientId && !f.user && !f.hasSecret) continue;
    const flags: string[] = [];
    if (ca['credentialProvider'] || ca['cyberArkCredentialProvider'] || ca['credentialProviderType']) flags.push('Uses a credential provider');
    flags.push(...tenantFlags(f.url, tenantHost));
    uses.push({ where: 'Source', object: String(s['name'] ?? s['id']), target: f.url ? hostOf(f.url) : '(no endpoint)', url: f.url, authType: f.authType ?? str(s['connectorName']) ?? str(s['type']), clientId: f.clientId, user: f.user, hasSecret: f.hasSecret, parameterStorage: false, flags });
  }
  const g = new Map<string, CredentialMap['groups'][number]>();
  for (const u of uses) {
    const key = `${u.target} | ${u.clientId ?? u.user ?? '(no client ID or user)'}`;
    const e = g.get(key) ?? { key, target: u.target, clientId: u.clientId, user: u.user, uses: 0, workflows: 0, sources: 0, inline: 0 };
    e.uses++;
    if (u.where === 'Workflow') e.workflows++;
    else e.sources++;
    if (u.hasSecret && !u.parameterStorage) e.inline++;
    g.set(key, e);
  }
  const groups = [...g.values()].sort((a, b) => b.uses - a.uses || a.key.localeCompare(b.key));
  return {
    uses: uses.sort((a, b) => a.target.localeCompare(b.target) || a.object.localeCompare(b.object)),
    groups,
    totals: {
      workflowSteps: uses.filter((u) => u.where === 'Workflow').length,
      sources: uses.filter((u) => u.where === 'Source').length,
      inline: uses.filter((u) => u.hasSecret && !u.parameterStorage).length,
      parameterStorage: uses.filter((u) => u.parameterStorage).length,
      otherTenant: uses.filter((u) => u.flags.some((f) => /another ISC tenant/.test(f))).length,
      thisTenantByName: uses.filter((u) => u.flags.some((f) => /this ISC tenant by name/.test(f))).length,
    },
    tenantHost,
    notes: [],
  };
}

export async function credentialMap(t: Transport, tenantHost: string, onProgress?: (m: string) => void): Promise<CredentialMap> {
  const notes: string[] = [];
  const workflows: Record<string, unknown>[] = [];
  const sources: Record<string, unknown>[] = [];
  onProgress?.('Reading workflows...');
  try {
    for await (const w of pageList(t, '/workflows/v1', {})) workflows.push(w);
  } catch (e) {
    notes.push(`Workflows: ${(e as { status?: number }).status === 403 ? 'no permission (sp:workflow:read)' : (e as Error).message}`);
  }
  onProgress?.('Reading sources...');
  try {
    for await (const s of pageList(t, '/sources/v1', {})) sources.push(s);
  } catch (e) {
    notes.push(`Sources: ${(e as { status?: number }).status === 403 ? 'no permission (idn:sources:read)' : (e as Error).message}`);
  }
  const m = credentialMapFrom(workflows, sources, tenantHost);
  m.notes = notes;
  return m;
}
