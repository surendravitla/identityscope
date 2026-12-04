/**
 * Non-human identities: service and machine accounts, API clients and personal access tokens
 * in one list, with owner, last use and what stands out. Read-only; built on the two readers
 * the Service accounts and API credentials pages already use.
 */
import { credentialsOverview } from './credentials.js';
import { serviceAccounts } from './model-insights.js';
import { pageList, type Transport } from './transport.js';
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
  /** Where the account rows came from: ISC's machine account list, or the machine flag on accounts. */
  from?: 'machine-accounts' | 'accounts';
}

export async function nonHumanIdentities(t: Transport, o: { now?: Date; unusedDays?: number; clientId?: string; onProgress?: (m: string) => void } = {}): Promise<NonHuman> {
  const unusedDays = o.unusedDays ?? 90;
  const now = o.now ?? new Date();
  const notes: string[] = [];
  const rows: NonHumanRow[] = [];
  let from: NonHuman['from'];
  const old = (d?: string) => (d ? (now.getTime() - Date.parse(d)) / 86_400_000 > unusedDays : false);
  try {
    const s = await serviceAccounts(t, { now, unusedDays, onProgress: o.onProgress });
    for (const r of s.rows) {
      rows.push({ kind: s.from === 'machine-accounts' ? 'Machine account' : 'Service account', name: r.account, where: r.source, owner: r.owner, ownerStatus: !r.owner ? 'no owner' : r.ownerState ?? 'unknown', lastUsed: r.lastUsed, enabled: r.enabled, standsOut: [...(r.subtype ? [r.subtype] : []), ...r.findings], attention: r.findings.length > 0 });
    }
    notes.push(...s.notes);
    from = s.from;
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
    from,
  };
}

export const nonHumanTable = (n: NonHuman): { columns: string[]; rows: Cell[][] } => ({
  columns: ['Kind', 'Name', 'Where', 'Owner', 'Owner status', 'Last used', 'Enabled', 'What stands out'],
  rows: n.rows.map((r) => [r.kind, r.name, r.where, r.owner ?? null, r.ownerStatus, r.lastUsed ?? null, r.enabled === undefined ? null : r.enabled, r.standsOut.join('; ') || null]),
});

// ------------------------------------------------------------ accounts ISC has not classified

export const DEFAULT_MACHINE_WORDS = ['svc', 'service', 'bot', 'app', 'api', 'batch', 'sa', 'sys', 'shared', 'generic'];
const WORD = /^[A-Za-z0-9]{1,20}$/;

export interface FoundAccount {
  how: 'Named like one' | 'Suggested by ISC';
  account: string;
  source: string;
  identity: string;
  disabled: boolean;
  hasAccess: boolean | null;
  why: string;
}

export interface CompareRow {
  source: string;
  /** Accounts on ISC's machine account list; null when the tenant has no such list. */
  inList: number | null;
  flagged: number;
  differ: string[];
  suggested: number | null;
  named: number;
  /** Accounts of this source that were read. */
  read: number;
}

export interface Unclassified {
  words: string[];
  accountsRead: number;
  compare: CompareRow[];
  found: FoundAccount[];
  /** How many accounts ISC was asked about, out of how many it could have been asked about. */
  asked: number;
  couldAsk: number;
  discovery: 'on' | 'off' | 'not asked';
  mode: MatchMode;
  /** Accounts ISC flags as machine accounts on the chosen sources. */
  flagged: Omit<FoundAccount, 'how' | 'why'>[];
  notes: string[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * How a word has to sit in a name:
 * - part: a separate part (svc_backup, bot-ticketing, svcBackup); "bottle" and "isabel" do not match;
 * - edge: also the start or end of a name without a separator (svcbackup, backupsvc);
 * - any: anywhere in the name.
 * The looser two apply to words of three letters or more; a two-letter word such as "sa" always needs to be a separate part.
 */
export type MatchMode = 'part' | 'edge' | 'any';

export function nameMatcher(words: string[], mode: MatchMode = 'part'): (name: string) => string | undefined {
  const list = words.filter((w) => WORD.test(w)).map((w) => w.toLowerCase());
  if (!list.length) return () => undefined;
  const part = new RegExp(`(?:^|[^a-z])(${list.join('|')})(?:[^a-z]|$)`, 'i');
  const long = list.filter((w) => w.length >= 3).sort((a, b) => b.length - a.length);
  const loose = !long.length || mode === 'part' ? undefined : new RegExp(mode === 'edge' ? `^(?:${long.join('|')})|(?:${long.join('|')})$` : long.join('|'), 'i');
  return (name) => {
    // svcBackup: a capital after a small letter starts a new part.
    const split = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return part.exec(split)?.[1]?.toLowerCase() ?? loose?.exec(name)?.[0]?.toLowerCase();
  };
}

/** The reasons in one recommendation, as text. The catalog turns reason IDs into sentences. */
function reasonsOf(rec: Record<string, unknown>, catalog: Map<string, string>): string {
  const out: string[] = [];
  for (const e of Array.isArray(rec['explanation']) ? rec['explanation'] : []) {
    if (typeof e === 'string') out.push(catalog.get(e) ?? e);
    else {
      const x = obj(e);
      const id = str(x['id']) ?? str(x['reasonId']) ?? str(x['reason']);
      const text = str(x['message']) ?? (id ? catalog.get(id) : undefined) ?? str(x['description']) ?? id;
      if (text) out.push(text);
    }
  }
  return [...new Set(out)].join('; ');
}

/**
 * On the chosen sources: accounts ISC has not classified as machine accounts but that are named
 * like one, what ISC's own machine account discovery suggests for them, and whether ISC's machine
 * account list and the machine flag on accounts give the same numbers.
 *
 * machineBySource: names on ISC's machine account list per source name, or undefined when the
 * tenant has no such list.
 */
export async function unclassifiedAccounts(
  t: Transport,
  o: { sourceIds: string[]; words?: string[]; mode?: MatchMode; askLimit?: number; machineBySource?: Map<string, string[]>; onProgress?: (m: string) => void },
): Promise<Unclassified> {
  const words = (o.words?.length ? o.words : DEFAULT_MACHINE_WORDS).filter((w) => WORD.test(w)).map((w) => w.toLowerCase());
  const mode: MatchMode = o.mode === 'edge' || o.mode === 'any' ? o.mode : 'part';
  const match = nameMatcher(words, mode);
  const flaggedRows: Unclassified['flagged'] = [];
  const askLimit = Math.max(0, Math.min(o.askLimit ?? 300, 2000));
  const notes: string[] = [];
  const found: FoundAccount[] = [];
  const compare: CompareRow[] = [];
  const toAsk: { id: string; rank: number; base: Omit<FoundAccount, 'how' | 'why'> }[] = [];
  let accountsRead = 0;

  for (const sourceId of o.sourceIds.filter((s) => /^[A-Za-z0-9-]+$/.test(s))) {
    let sourceName = sourceId;
    const flagged: string[] = [];
    let named = 0;
    let read = 0;
    for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq "${sourceId}"` }, { max: 1_000_000 })) {
      accountsRead++;
      read++;
      if (accountsRead % 5000 === 0) o.onProgress?.(`Reading accounts... ${accountsRead.toLocaleString('en-US')}`);
      sourceName = str(a['sourceName']) ?? str(obj(a['source'])['name']) ?? sourceName;
      const name = String(a['name'] ?? a['nativeIdentity'] ?? a['id']);
      const person = str(obj(a['identity'])['name']);
      if (a['isMachine'] === true) {
        flagged.push(name);
        flaggedRows.push({ account: name, source: sourceName, identity: a['uncorrelated'] === true || !(person ?? a['identityId']) ? 'not linked' : `linked to ${person ?? 'an identity'}`, disabled: a['disabled'] === true, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null });
        continue;
      }
      const base = { account: name, source: sourceName, identity: a['uncorrelated'] === true || !(person ?? a['identityId']) ? 'not linked' : `linked to ${person ?? 'an identity'}`, disabled: a['disabled'] === true, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null };
      const word = match(name);
      if (word) {
        named++;
        found.push({ how: 'Named like one', ...base, why: `name contains "${word}"` });
      }
      const id = str(a['id']);
      if (id && /^[A-Za-z0-9-]+$/.test(id)) toAsk.push({ id, rank: word ? 0 : a['uncorrelated'] === true ? 1 : 2, base });
    }
    const list = o.machineBySource?.get(sourceName.toLowerCase());
    const inList = o.machineBySource ? (list ?? []).length : null;
    const a = new Set(flagged.map((x) => x.toLowerCase()));
    const b = new Set((list ?? []).map((x) => x.toLowerCase()));
    const differ = o.machineBySource ? [...flagged.filter((x) => !b.has(x.toLowerCase())).map((x) => `${x} (flagged, not on the list)`), ...(list ?? []).filter((x) => !a.has(x.toLowerCase())).map((x) => `${x} (on the list, not flagged)`)] : [];
    compare.push({ source: sourceName, inList, flagged: flagged.length, differ: differ.slice(0, 50), suggested: null, named, read });
  }

  // ISC answers for one account at a time, so only so many are asked: named ones first, then unlinked ones.
  let discovery: Unclassified['discovery'] = 'not asked';
  let asked = 0;
  if (askLimit && toAsk.length) {
    const tx = { request: (r) => t.request({ ...r, experimental: true }) } as Transport;
    const catalog = new Map<string, string>();
    try {
      const r = await tx.request({ method: 'GET', path: '/ai-recommendations/v1/reasons/machine-account-discovery' });
      for (const x of Array.isArray(r.data) ? r.data.map(obj) : []) {
        const id = str(x['id']);
        const text = str(x['message']);
        if (id && text) catalog.set(id, text);
      }
      discovery = 'on';
    } catch (e) {
      const st = (e as { status?: number }).status;
      discovery = 'off';
      if (st !== 404) notes.push( st === 403 ? 'ISC did not allow reading machine account discovery with these credentials.' : `Machine account discovery could not be read (${(e as Error).message.split('\n')[0]}).`);
    }
    if (discovery === 'on') {
      toAsk.sort((x, y) => x.rank - y.rank);
      const batch = toAsk.slice(0, askLimit);
      const perSource = new Map<string, number>();
      let next = 0;
      let refused = false;
      const worker = async () => {
        while (next < batch.length && !refused) {
          const one = batch[next++]!;
          try {
            const rec = obj((await tx.request({ method: 'GET', path: `/accounts/v1/${one.id}/recommendation` })).data);
            asked++;
            if (asked % 50 === 0) o.onProgress?.(`Asking ISC what it suggests... ${asked} of ${batch.length}`);
            if (rec['isMachine'] !== true) continue;
            perSource.set(one.base.source, (perSource.get(one.base.source) ?? 0) + 1);
            found.push({ how: 'Suggested by ISC', ...one.base, why: reasonsOf(rec, catalog) || 'ISC gives no reason' });
          } catch (e) {
            const st = (e as { status?: number }).status;
            if (st === 404 || st === 403) refused = true;
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (refused && !asked) {
        discovery = 'off';
        notes.push('ISC did not answer for single accounts, so there are no suggestions from ISC.');
      } else {
        for (const c of compare) c.suggested = perSource.get(c.source) ?? 0;
        if (toAsk.length > batch.length) notes.push(`ISC was asked about ${batch.length.toLocaleString('en-US')} of ${toAsk.length.toLocaleString('en-US')} unclassified accounts (accounts named like a service account first, then accounts not linked to an identity). ISC answers for one account at a time; raise the number to ask about more.`);
      }
    }
  }

  const rank = { 'Suggested by ISC': 0, 'Named like one': 1 } as const;
  found.sort((x, y) => rank[x.how] - rank[y.how] || x.source.localeCompare(y.source) || x.account.localeCompare(y.account));
  return { words, accountsRead, compare, found, asked, couldAsk: toAsk.length, discovery, mode, flagged: flaggedRows, notes };
}

export const unclassifiedTable = (u: Unclassified): { columns: string[]; rows: Cell[][] } => ({
  columns: ['How it was found', 'Account', 'Source', 'Identity', 'State', 'Has access', 'Why'],
  rows: u.found.map((r) => [r.how, r.account, r.source, r.identity, r.disabled ? 'disabled' : 'active', r.hasAccess, r.why]),
});

/**
 * On a tenant without a machine account list, the accounts ISC flags as machine on the chosen sources
 * are the classified ones: they join the main list. With a list, they are in it already.
 */
export function addFlagged(n: NonHuman, u: Unclassified): void {
  if (n.from === 'machine-accounts') return;
  for (const f of u.flagged) n.rows.push({ kind: 'Service account', name: f.account, where: f.source, ownerStatus: 'unknown', enabled: !f.disabled, standsOut: [f.identity], attention: false });
  n.totals.accounts += u.flagged.length;
  n.totals.all += u.flagged.length;
}
