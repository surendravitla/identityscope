/**
 * API credentials: personal access tokens and API clients (OAuth), with when
 * they expire, when they were last used, who owns them and how much they can
 * do. Read-only. Secrets are never read: any field named like "secret" is
 * dropped from the answer before anything else looks at it.
 */
import { pageSearch, type Transport } from './transport.js';
import { plainReason } from './plain.js';

/** Both lists take no limit or offset (SailPoint's spec): one request returns them all. */
async function readAll(t: Transport, path: string, query: Record<string, string> = {}): Promise<Record<string, unknown>[]> {
  const res = await t.request({ method: 'GET', path, query });
  return Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
}

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;

export type CredentialKind = 'Personal access token' | 'API client';

export interface Credential {
  kind: CredentialKind;
  id: string;
  name: string;
  ownerId?: string;
  owner?: string;
  ownerStatus?: 'active' | 'left' | 'no longer in ISC';
  created?: string;
  lastUsed?: string;
  /** Personal access tokens only; null means it never expires. */
  expires?: string | null;
  daysToExpiry?: number | null;
  enabled?: boolean;
  managed?: boolean;
  grantTypes?: string[];
  scopes: string[];
  /** Can change things, or has every right of its owner. */
  broad: boolean;
  /** The credential this connection of IdentityScope uses. */
  thisConnection: boolean;
  flags: string[];
  /** Higher is more urgent; used to sort. */
  urgency: number;
}

export interface CredentialsOverview {
  credentials: Credential[];
  totals: { tokens: number; clients: number; expired: number; expiringSoon: number; neverExpire: number; unused: number; ownerLeft: number; broad: number };
  /** When the token this connection uses expires, if it is a personal access token we can see. */
  thisConnection?: { name: string; expires: string | null; daysToExpiry: number | null };
  notes: string[];
  expiringDays: number;
  unusedDays: number;
}

/** Removes anything that looks like a secret, at any depth. */
export function withoutSecrets<T>(v: T): T {
  if (Array.isArray(v)) return v.map(withoutSecrets) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!/secret|password|token$|private.?key/i.test(k)) out[k] = withoutSecrets(x);
    return out as T;
  }
  return v;
}

const scopesOf = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(/\s+/) : []);
/** sp:scopes:all, any manage scope, or no scope at all (the owner's full rights). */
export const isBroad = (scopes: string[]) => scopes.length === 0 || scopes.some((s) => s === 'sp:scopes:all' || /:manage$/.test(s) || s === 'sp:scopes:default');

function daysBetween(a: Date, b: Date) {
  return Math.floor((b.getTime() - a.getTime()) / DAY);
}

/** When this connection's own token expires: needs only the right to read one's own tokens. */
export async function ownTokenExpiry(t: Transport, clientId: string | undefined, now = new Date()): Promise<{ name: string; expires: string | null; daysToExpiry: number | null; ownerId?: string } | undefined> {
  if (!clientId) return undefined;
  for (const raw of await readAll(t, '/personal-access-tokens/v1', { 'owner-id': 'me' })) {
    const p = withoutSecrets(raw);
    if (p['id'] !== clientId) continue;
    const exp = str(p['expirationDate']) ?? null;
    const owner = (p['owner'] ?? {}) as Record<string, unknown>;
    return { name: String(p['name'] ?? clientId), expires: exp, daysToExpiry: exp ? daysBetween(now, new Date(exp)) : null, ownerId: typeof owner['id'] === 'string' ? owner['id'] : undefined };
  }
  return undefined;
}

export async function credentialsOverview(t: Transport, o: { now?: Date; expiringDays?: number; unusedDays?: number; clientId?: string; onProgress?: (m: string) => void } = {}): Promise<CredentialsOverview> {
  const now = o.now ?? new Date();
  const expiringDays = o.expiringDays ?? 30;
  const unusedDays = o.unusedDays ?? 90;
  const notes: string[] = [];
  const list: Credential[] = [];
  const reason = plainReason;

  o.onProgress?.('Reading personal access tokens...');
  try {
    let tokens: Record<string, unknown>[];
    try {
      tokens = await readAll(t, '/personal-access-tokens/v1');
    } catch (e) {
      if ((e as { status?: number }).status !== 403) throw e;
      tokens = await readAll(t, '/personal-access-tokens/v1', { 'owner-id': 'me' });
      notes.push('Only your own personal access tokens are shown. Reading every token needs the scope sp:all-personal-access-tokens:read.');
    }
    for (const raw of tokens) {
      const p = withoutSecrets(raw);
      const owner = obj(p['owner']);
      const scopes = scopesOf(p['scope']);
      const exp = str(p['expirationDate']) ?? null;
      list.push({
        kind: 'Personal access token',
        id: String(p['id']),
        name: String(p['name'] ?? p['id']),
        ownerId: str(owner['id']),
        owner: str(owner['name']),
        created: str(p['created']),
        lastUsed: str(p['lastUsed']),
        expires: exp,
        daysToExpiry: exp ? daysBetween(now, new Date(exp)) : null,
        managed: p['managed'] === true,
        scopes,
        broad: isBroad(scopes),
        thisConnection: p['id'] === o.clientId,
        flags: [],
        urgency: 0,
      });
    }
  } catch (e) {
    notes.push(`Personal access tokens: ${reason(e)}. Reading them needs the scope sp:all-personal-access-tokens:read, or sp:my-personal-access-tokens:read for your own.`);
  }

  o.onProgress?.('Reading API clients...');
  try {
    for (const raw of await readAll(t, '/oauth-clients/v1')) {
      const c = withoutSecrets(raw);
      const scopes = scopesOf(c['scope']);
      list.push({
        kind: 'API client',
        id: String(c['id']),
        name: String(c['name'] ?? c['id']),
        created: str(c['created']),
        lastUsed: str(c['lastUsed']),
        enabled: c['enabled'] !== false,
        grantTypes: Array.isArray(c['grantTypes']) ? (c['grantTypes'] as unknown[]).map(String) : [],
        scopes,
        broad: isBroad(scopes),
        thisConnection: c['id'] === o.clientId,
        flags: [],
        urgency: 0,
      });
    }
  } catch (e) {
    notes.push(`API clients: ${reason(e)}. Reading them needs the scope sp:oauth-client:read.`);
  }

  // Owners of tokens: still here, left, or removed?
  const ids = [...new Set(list.map((c) => c.ownerId).filter((x): x is string => !!x))];
  const found = new Map<string, Record<string, unknown>>();
  let ownersChecked = false;
  if (ids.length) {
    o.onProgress?.('Checking the owners...');
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        for await (const d of pageSearch(t, ['identities'], `id:(${chunk.map((x) => JSON.stringify(x)).join(' OR ')})`, { fields: ['id', 'name', 'displayName', 'inactive', 'attributes'] })) {
          if (chunk.includes(String(d['id']))) found.set(String(d['id']), d);
        }
      }
      ownersChecked = true;
    } catch (e) {
      notes.push(`Owners: ${reason(e)}; their status is not shown.`);
    }
  }

  for (const c of list) {
    if (c.ownerId && ownersChecked) {
      const d = found.get(c.ownerId);
      const lc = d ? str(obj(d['attributes'])['cloudLifecycleState']) : undefined;
      c.ownerStatus = !d ? 'no longer in ISC' : d['inactive'] === true || LEFT.test(lc ?? '') ? 'left' : 'active';
      if (d) c.owner = str(d['displayName']) ?? str(d['name']) ?? c.owner;
    }
    // Managed by SailPoint (for example for workflows): not something to clean up by hand.
    if (c.managed) continue;
    if (c.kind === 'Personal access token') {
      if (c.expires === null) {
        c.flags.push('Never expires');
        c.urgency += c.broad ? 3 : 1;
      } else if (c.daysToExpiry !== null && c.daysToExpiry !== undefined) {
        if (c.daysToExpiry < 0) {
          c.flags.push(`Expired ${-c.daysToExpiry} day${c.daysToExpiry === -1 ? '' : 's'} ago`);
          c.urgency += 1;
        } else if (c.daysToExpiry <= expiringDays) {
          c.flags.push(c.daysToExpiry === 0 ? 'Expires today' : `Expires in ${c.daysToExpiry} day${c.daysToExpiry === 1 ? '' : 's'}`);
          c.urgency += c.lastUsed && daysBetween(new Date(c.lastUsed), now) <= unusedDays ? 6 : 3;
        }
      }
    }
    if (c.enabled === false) c.flags.push('Disabled');
    const expired = c.daysToExpiry !== null && c.daysToExpiry !== undefined && c.daysToExpiry < 0;
    if (!expired && c.enabled !== false) {
      if (!c.lastUsed) {
        if (c.created && daysBetween(new Date(c.created), now) > unusedDays) {
          c.flags.push('Never used');
          c.urgency += 2;
        }
      } else if (daysBetween(new Date(c.lastUsed), now) > unusedDays) {
        c.flags.push(`Not used for ${daysBetween(new Date(c.lastUsed), now)} days`);
        c.urgency += 2;
      }
      if (c.ownerStatus === 'left' || c.ownerStatus === 'no longer in ISC') {
        c.flags.push(c.ownerStatus === 'left' ? 'Owner has left' : 'Owner no longer in ISC');
        c.urgency += 5;
      }
      if (c.broad) {
        c.flags.push(c.scopes.length ? 'Can change things' : 'All of its owner’s rights');
        c.urgency += 1;
      }
    }
  }
  list.sort((a, b) => Number(b.thisConnection) - Number(a.thisConnection) || b.urgency - a.urgency || a.name.localeCompare(b.name));
  const active = (c: Credential) => !(c.daysToExpiry !== null && c.daysToExpiry !== undefined && c.daysToExpiry < 0) && c.enabled !== false;
  const me = list.find((c) => c.thisConnection && c.kind === 'Personal access token');
  return {
    credentials: list,
    totals: {
      tokens: list.filter((c) => c.kind === 'Personal access token').length,
      clients: list.filter((c) => c.kind === 'API client').length,
      expired: list.filter((c) => c.daysToExpiry !== null && c.daysToExpiry !== undefined && c.daysToExpiry < 0).length,
      expiringSoon: list.filter((c) => c.daysToExpiry !== null && c.daysToExpiry !== undefined && c.daysToExpiry >= 0 && c.daysToExpiry <= expiringDays).length,
      neverExpire: list.filter((c) => c.kind === 'Personal access token' && c.expires === null).length,
      unused: list.filter((c) => active(c) && c.flags.some((f) => /^Not used|^Never used/.test(f))).length,
      ownerLeft: list.filter((c) => active(c) && (c.ownerStatus === 'left' || c.ownerStatus === 'no longer in ISC')).length,
      broad: list.filter((c) => active(c) && c.broad).length,
    },
    thisConnection: me ? { name: me.name, expires: me.expires ?? null, daysToExpiry: me.daysToExpiry ?? null } : undefined,
    notes,
    expiringDays,
    unusedDays,
  };
}
