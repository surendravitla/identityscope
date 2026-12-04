/**
 * Non-human identities: service and machine accounts, API clients and personal access tokens
 * in one list, with owner, last use and what stands out. Read-only; built on the two readers
 * the Service accounts and API credentials pages already use.
 */
import { credentialsOverview } from './credentials.js';
import { serviceAccounts } from './model-insights.js';
import type { Transport } from './transport.js';
import type { Cell } from './types.js';

export type NonHumanKind = 'Service account' | 'Machine account' | 'API client' | 'Personal access token';
export interface NonHumanRow {
  kind: NonHumanKind;
  name: string;
  where: string;
  owner?: string;
  ownerId?: string;
  ownerStatus: string;
  lastUsed?: string;
  enabled?: boolean;
  standsOut: string[];
  attention: boolean;
}
export interface NonHuman {
  rows: NonHumanRow[];
  totals: { all: number; accounts: number; machine: number; credentials: number; ownerProblem: number; unused: number; attention: number };
  unusedDays: number;
  notes: string[];
}

export async function nonHumanIdentities(t: Transport, o: { now?: Date; unusedDays?: number; clientId?: string; onProgress?: (m: string) => void } = {}): Promise<NonHuman> {
  const unusedDays = o.unusedDays ?? 90;
  const now = o.now ?? new Date();
  const notes: string[] = [];
  const rows: NonHumanRow[] = [];
  const old = (d?: string) => (d ? (now.getTime() - Date.parse(d)) / 86_400_000 > unusedDays : false);
  try {
    const s = await serviceAccounts(t, { now, unusedDays, onProgress: o.onProgress });
    for (const r of s.rows) {
      rows.push({ kind: s.from === 'machine-accounts' ? 'Machine account' : 'Service account', name: r.account, where: r.source, owner: r.owner, ownerStatus: !r.owner ? 'no owner' : r.ownerState ?? 'unknown', lastUsed: r.lastUsed, enabled: r.enabled, standsOut: [...(r.subtype ? [r.subtype] : []), ...r.findings], attention: r.findings.length > 0 });
    }
    notes.push(...s.notes);
  } catch (e) {
    notes.push(`Service and machine accounts could not be read (${(e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message.split('\n')[0]}).`);
  }
  try {
    const c = await credentialsOverview(t, { now, unusedDays, clientId: o.clientId, onProgress: o.onProgress });
    for (const x of c.credentials) {
      rows.push({ kind: x.kind, name: x.name, where: 'ISC', owner: x.owner, ownerId: x.ownerId, ownerStatus: !x.owner && !x.ownerId ? 'no owner' : x.ownerStatus ?? 'unknown', lastUsed: x.lastUsed, enabled: x.enabled, standsOut: [...(x.thisConnection ? ['used by IdentityScope now'] : []), ...x.flags], attention: x.urgency > 0 });
    }
    notes.push(...c.notes);
  } catch (e) {
    notes.push(`API clients and personal access tokens could not be read (${(e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message.split('\n')[0]}).`);
  }
  const ownerProblem = (r: NonHumanRow) => r.ownerStatus !== 'active' && r.ownerStatus !== 'unknown';
  rows.sort((a, b) => Number(b.attention) - Number(a.attention) || Number(ownerProblem(b)) - Number(ownerProblem(a)) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  const isAccount = (r: NonHumanRow) => r.kind === 'Service account' || r.kind === 'Machine account';
  return {
    rows,
    totals: { all: rows.length, accounts: rows.filter((r) => r.kind === 'Service account').length, machine: rows.filter((r) => r.kind === 'Machine account').length, credentials: rows.filter((r) => !isAccount(r)).length, ownerProblem: rows.filter(ownerProblem).length, unused: rows.filter((r) => old(r.lastUsed)).length, attention: rows.filter((r) => r.attention).length },
    unusedDays,
    notes: [...new Set(notes)],
  };
}

export const nonHumanTable = (n: NonHuman): { columns: string[]; rows: Cell[][] } => ({
  columns: ['Kind', 'Name', 'Where', 'Owner', 'Owner status', 'Last used', 'Enabled', 'What stands out'],
  rows: n.rows.map((r) => [r.kind, r.name, r.where, r.owner ?? null, r.ownerStatus, r.lastUsed ?? null, r.enabled === undefined ? null : r.enabled, r.standsOut.join('; ') || null]),
});
