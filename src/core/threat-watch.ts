/**
 * Threat signals that compare what exists with what ISC did.
 *
 * - Privileged access gained: privileged entitlements a person holds now and did not hold at the
 *   previous look, each checked against what ISC itself provisioned in between.
 * - Accounts created outside ISC: new accounts that ISC found on a source and did not create.
 * - Sensitive changes: configuration changes that weaken controls, new API credentials.
 * - Risk by person: the signals of all threat screens per person.
 *
 * Signals for a person to look at, not verdicts. Read-only.
 */
import type { KindComparison } from './compare.js';
import type { Credential } from './credentials.js';
import { peopleById } from './operations-watch.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const DAY = 86_400_000;

// ------------------------------------------------------------ privileged access gained

export interface PrivilegedFinding {
  /** person id | entitlement id */
  key: string;
  found: string;
  person: string;
  personState: string;
  entitlement: string;
  source: string;
  /** How the person holds it in ISC's model. */
  via: 'direct' | 'through a role or access profile';
  how: 'Provisioned by ISC' | 'No ISC record';
  when?: string;
  requestedBy?: string;
  newPerson: boolean;
}

export interface PrivilegedLook {
  /** True when there was no earlier look to compare with. */
  baseline: boolean;
  since?: string;
  taken: string;
  /** Every privileged holding now, to keep for the next look. */
  keys: string[];
  fresh: PrivilegedFinding[];
  totals: { holdings: number; people: number; fresh: number; outside: number; lost: number };
  notes: string[];
}

/**
 * Reads who holds privileged entitlements now. With the holdings of an earlier look, lists what is
 * new since then and whether ISC provisioned it in between.
 */
export async function privilegedGained(t: Transport, o: { now?: Date; previous?: { taken: string; keys: Iterable<string> }; onProgress?: (m: string) => void } = {}): Promise<PrivilegedLook> {
  const now = o.now ?? new Date();
  const prev = o.previous ? new Set(o.previous.keys) : undefined;
  const sinceMs = o.previous ? Date.parse(o.previous.taken) : NaN;
  const notes: string[] = [];
  const keys: string[] = [];
  const fresh: (PrivilegedFinding & { personId: string; value?: string })[] = [];
  let people = 0;
  o.onProgress?.('Reading who holds privileged access...');
  for await (const d of pageSearch(t, ['identities'], '@access(privileged:true)', { includeNested: true, fields: ['id', 'name', 'displayName', 'inactive', 'created', 'attributes.cloudLifecycleState', 'access'] })) {
    const id = str(d['id']);
    if (!id) continue;
    let any = false;
    for (const a of arr(d['access']).map(obj)) {
      if (a['privileged'] !== true || String(a['type'] ?? '').toUpperCase() !== 'ENTITLEMENT') continue;
      const entId = str(a['id']);
      if (!entId) continue;
      any = true;
      const key = `${id}|${entId}`;
      keys.push(key);
      if (prev && !prev.has(key) && fresh.length < 20_000) {
        const created = str(d['created']);
        fresh.push({
          key,
          found: now.toISOString(),
          personId: id,
          person: String(d['displayName'] ?? d['name'] ?? id),
          personState: d['inactive'] === true ? String(obj(d['attributes'])['cloudLifecycleState'] ?? 'inactive') : String(obj(d['attributes'])['cloudLifecycleState'] ?? 'active'),
          entitlement: String(a['displayName'] ?? a['name'] ?? entId),
          source: String(obj(a['source'])['name'] ?? ''),
          via: a['standalone'] === false ? 'through a role or access profile' : 'direct',
          how: 'No ISC record',
          value: str(a['value']) ?? str(a['name']),
          newPerson: !!created && Number.isFinite(sinceMs) && Date.parse(created) > sinceMs,
        });
      }
    }
    if (any && ++people % 5000 === 0) o.onProgress?.(`Reading who holds privileged access... ${people.toLocaleString('en-US')} identities`);
  }
  if (!prev) {
    notes.push('This is the first look, so there is nothing to compare with yet. The holdings are remembered on this computer; run it again later (or schedule it) to see what was gained in between.');
    return { baseline: true, taken: now.toISOString(), keys, fresh: [], totals: { holdings: keys.length, people, fresh: 0, outside: 0, lost: 0 }, notes };
  }
  // What did ISC itself add for these people since the previous look?
  if (fresh.length) {
    o.onProgress?.('Reading what ISC provisioned since the previous look...');
    const wanted = new Set(fresh.map((f) => f.personId));
    const added = new Map<string, { when: string; by?: string }>();
    try {
      for await (const a of pageSearch(t, ['accountactivities'], `created:>=${new Date(sinceMs - DAY).toISOString().slice(0, 10)}`, { includeNested: true, fields: ['created', 'recipient', 'requester', 'accountRequests'], max: 2_000_000 })) {
        const rid = str(obj(a['recipient'])['id']);
        if (!rid || !wanted.has(rid)) continue;
        for (const r of arr(a['accountRequests']).map(obj)) {
          for (const x of arr(r['attributeRequests']).map(obj)) {
            if (!/^add$/i.test(String(x['op'] ?? ''))) continue;
            for (const v of Array.isArray(x['value']) ? (x['value'] as unknown[]) : [x['value']]) {
              if (typeof v === 'string' && v) added.set(`${rid}|${v.toLowerCase()}`, { when: String(a['created'] ?? ''), by: str(obj(a['requester'])['name']) });
            }
          }
        }
      }
      for (const f of fresh) {
        const hit = f.value ? added.get(`${f.personId}|${f.value.toLowerCase()}`) ?? added.get(`${f.personId}|${f.entitlement.toLowerCase()}`) : undefined;
        if (hit) {
          f.how = 'Provisioned by ISC';
          f.when = hit.when;
          f.requestedBy = hit.by;
        }
      }
    } catch (e) {
      notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot search account activities, so it could not be checked whether ISC provisioned the new access. Everything new is listed as "No ISC record".' : `What ISC provisioned could not be read: ${(e as Error).message}`);
    }
  }
  const now2 = new Set(keys);
  let lost = 0;
  for (const k of prev) if (!now2.has(k)) lost++;
  const out = fresh.map(({ personId: _p, value: _v, ...f }) => f).sort((a, b) => (a.how === b.how ? a.person.localeCompare(b.person) : a.how === 'No ISC record' ? -1 : 1));
  notes.push('“No ISC record” means ISC found the privileged entitlement on the account at aggregation and did not provision it itself since the previous look: it was granted on the application, or came with a new or newly correlated account. “Provisioned by ISC” came from a request, a role or a lifecycle change.');
  if (out.some((f) => f.newPerson)) notes.push('Identities marked “new identity” appeared in ISC since the previous look; what they already had on the application arrives with them.');
  return { baseline: false, since: o.previous!.taken, taken: now.toISOString(), keys, fresh: out, totals: { holdings: keys.length, people, fresh: out.length, outside: out.filter((f) => f.how === 'No ISC record').length, lost }, notes };
}

// ------------------------------------------------------------ accounts created outside ISC

export interface OutsideAccount {
  account: string;
  nativeIdentity: string;
  source: string;
  created: string;
  owner: string;
  ownerState: string;
  hasEntitlements: boolean;
  disabled: boolean;
  signals: string[];
}

/**
 * Accounts that appeared in ISC in the period and that ISC says it did not create (origin
 * AGGREGATED), on sources that are not authoritative.
 */
export async function accountsOutsideIsc(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: OutsideAccount[]; more: number; bySource: { source: string; fresh: number; total: number | null; note: string }[]; totals: { accounts: number; uncorrelated: number; ownerLeft: number; withAccess: number; sources: number; provisioned: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const since = new Date(now.getTime() - days * DAY);
  const notes: string[] = [];
  const authoritative = new Set<string>();
  const sourceName = new Map<string, string>();
  for await (const s of pageList(t, '/sources/v1', {})) {
    sourceName.set(String(s['id']), String(s['name'] ?? s['id']));
    if (s['authoritative'] === true) authoritative.add(String(s['id']));
  }
  o.onProgress?.('Reading accounts that appeared in the period...');
  const sinceIso = since.toISOString().replace(/\.\d+Z$/, 'Z');
  const found: (OutsideAccount & { ownerId?: string; sourceId: string })[] = [];
  let provisioned = 0;
  let unknownOrigin = 0;
  let n = 0;
  for await (const a of pageList(t, '/accounts/v1', { filters: `created ge ${sinceIso}`, sorters: '-created' }, { max: 1_000_000 })) {
    const created = str(a['created']);
    // Checked again here, so a tenant that ignores the filter cannot produce wrong rows.
    if (!created || Date.parse(created) < since.getTime()) continue;
    const sid = String(a['sourceId'] ?? obj(a['source'])['id'] ?? '');
    if (authoritative.has(sid)) continue;
    if (++n % 5000 === 0) o.onProgress?.(`Reading accounts that appeared in the period... ${n.toLocaleString('en-US')}`);
    const origin = a['origin'];
    if (origin === 'PROVISIONED') {
      provisioned++;
      continue;
    }
    if (origin !== 'AGGREGATED') {
      unknownOrigin++;
      continue;
    }
    const identity = obj(a['identity']);
    const uncorrelated = a['uncorrelated'] === true || !str(a['identityId']);
    found.push({
      account: String(a['name'] ?? a['nativeIdentity'] ?? ''),
      nativeIdentity: String(a['nativeIdentity'] ?? ''),
      source: String(a['sourceName'] ?? sourceName.get(sid) ?? sid),
      sourceId: sid,
      created,
      owner: uncorrelated ? '' : String(identity['name'] ?? ''),
      ownerId: uncorrelated ? undefined : str(a['identityId']),
      ownerState: uncorrelated ? 'nobody (uncorrelated)' : '',
      hasEntitlements: a['hasEntitlements'] === true,
      disabled: a['disabled'] === true,
      signals: [],
    });
  }
  const people = await peopleById(t, found.map((f) => f.ownerId ?? '').filter(Boolean), o.onProgress).catch(() => new Map());
  // A source where most accounts are new was probably connected in the period: expected, not a signal.
  const perSource = new Map<string, number>();
  for (const f of found) perSource.set(f.sourceId, (perSource.get(f.sourceId) ?? 0) + 1);
  const bySource: { source: string; fresh: number; total: number | null; note: string; id: string }[] = [];
  for (const [sid, fresh] of perSource) {
    let total: number | null = null;
    try {
      const res = await t.request({ method: "GET", path: "/accounts/v1", query: { filters: `sourceId eq "${sid}"`, limit: 1, offset: 0, count: true } });
      const c = Number(res.headers['x-total-count']);
      total = Number.isFinite(c) ? c : null;
    } catch {
      total = null;
    }
    const bulk = total !== null && total > 0 && fresh / total >= 0.5 && fresh >= 20;
    bySource.push({ id: sid, source: sourceName.get(sid) ?? sid, fresh, total, note: bulk ? 'Most accounts of this source are new: probably connected or first aggregated in the period' : '' });
  }
  const bulkSources = new Set(bySource.filter((b) => b.note).map((b) => b.id));
  for (const f of found) {
    const p = f.ownerId ? people.get(f.ownerId) : undefined;
    if (p) {
      f.owner = p.name ?? f.owner;
      f.ownerState = p.active ? p.lifecycle ?? 'active' : p.lifecycle ?? 'inactive';
      if (!p.active) f.signals.push('Owner has left');
    } else if (!f.ownerId) f.signals.push('Nobody owns it');
    if (f.hasEntitlements) f.signals.push('Already has access');
    if (bulkSources.has(f.sourceId)) f.signals = ['Source newly connected'];
  }
  const weight = (f: OutsideAccount) => (f.signals.includes('Source newly connected') ? -1 : f.signals.length);
  found.sort((a, b) => weight(b) - weight(a) || b.created.localeCompare(a.created));
  const rows = found.slice(0, 20_000).map(({ ownerId: _o, sourceId: _s, ...f }) => f);
  const real = found.filter((f) => !f.signals.includes('Source newly connected'));
  notes.push('Accounts ISC found at aggregation and did not create itself (ISC marks each account as aggregated or provisioned). Accounts on authoritative (HR) sources are left out. Someone may have created them on the application for good reason; an account nobody owns that already has access deserves a look first.');
  if (unknownOrigin) notes.push(`${unknownOrigin.toLocaleString('en-US')} new accounts carry no origin in ISC and are left out, because it cannot be said who created them.`);
  return { days, rows, more: Math.max(0, found.length - rows.length), bySource: bySource.map(({ id: _i, ...b }) => b).sort((a, b) => b.fresh - a.fresh), totals: { accounts: real.length, uncorrelated: real.filter((f) => f.signals.includes('Nobody owns it')).length, ownerLeft: real.filter((f) => f.signals.includes('Owner has left')).length, withAccess: real.filter((f) => f.hasEntitlements).length, sources: bySource.length, provisioned }, notes };
}

// ------------------------------------------------------------ sensitive changes

export interface SensitiveChange {
  severity: 'high' | 'medium';
  area: string;
  object: string;
  change: string;
  why: string;
  who: string;
  when: string;
}

const AREAS: Partial<Record<KindComparison['kind'], { area: string; severity: 'high' | 'medium'; why: string }>> = {
  sources: { area: 'Source', severity: 'medium', why: 'Changes what ISC reads from and writes to the application' },
  connectorRules: { area: 'Connector rule', severity: 'high', why: 'Code that runs on every aggregation or provisioning of a source' },
  ruleUsage: { area: 'Rule attached to a source', severity: 'high', why: 'Decides which code runs for a source' },
  lifecycleStates: { area: 'Lifecycle state', severity: 'high', why: 'Decides what happens to accounts and access of leavers' },
  identityProfiles: { area: 'Identity profile', severity: 'medium', why: 'Decides who becomes an identity and how attributes are worked out' },
  transforms: { area: 'Transform', severity: 'medium', why: 'Works out identity attributes that roles and lifecycle states depend on' },
  passwordPolicies: { area: 'Password policy', severity: 'high', why: 'Sets how strong passwords must be' },
  sodPolicies: { area: 'SOD policy', severity: 'high', why: 'A control against toxic combinations of access' },
  workflows: { area: 'Workflow', severity: 'medium', why: 'Automation that can act on identities and access' },
  triggerSubscriptions: { area: 'Event trigger subscription', severity: 'high', why: 'Sends tenant events to a workflow or an outside address' },
  governanceGroups: { area: 'Governance group', severity: 'medium', why: 'Its members can approve access and reviews' },
};

/** Paths in a source that weaken a safety setting; everything else on a source is medium. */
const SOURCE_HIGH = /deleteThreshold|rule|cluster|owner|managementWorkgroup|features/i;

/**
 * The changes between two configuration snapshots that touch controls, plus API credentials
 * created in between. "who" is filled in from audit events when an event names the same object.
 */
export function sensitiveChanges(diff: KindComparison[], o: { from: string; to: string; credentials?: Credential[]; events?: { when: string; actor: string; event: string; target: string }[] }): { rows: SensitiveChange[]; totals: { high: number; medium: number; credentials: number; areas: number }; skipped: string[] } {
  const rows: SensitiveChange[] = [];
  const skipped: string[] = [];
  const lastEvent = new Map<string, { when: string; actor: string }>();
  for (const e of o.events ?? []) {
    const k = e.target.toLowerCase();
    if (!k) continue;
    const cur = lastEvent.get(k);
    if (!cur || e.when > cur.when) lastEvent.set(k, { when: e.when, actor: e.actor });
  }
  const who = (name: string) => lastEvent.get(name.toLowerCase()) ?? { when: '', actor: '' };
  for (const k of diff) {
    const a = AREAS[k.kind];
    if (!a) continue;
    if (k.error) {
      skipped.push(`${k.label}: ${k.error}`);
      continue;
    }
    for (const name of k.onlyB) rows.push({ severity: a.severity, area: a.area, object: name, change: 'Added', why: a.why, who: who(name).actor, when: who(name).when });
    for (const name of k.onlyA) rows.push({ severity: 'high', area: a.area, object: name, change: 'Removed', why: a.why, who: who(name).actor, when: who(name).when });
    for (const d of k.different) {
      const high = a.severity === 'high' || (k.kind === 'sources' && d.differences.some((x) => SOURCE_HIGH.test(x.path)));
      const shown = d.differences.slice(0, 6).map((x) => `${x.path}: ${x.a} → ${x.b}`).join(' | ') + (d.differences.length > 6 ? ` | and ${d.differences.length - 6} more` : '');
      rows.push({ severity: high ? 'high' : 'medium', area: a.area, object: d.name, change: shown, why: a.why, who: who(d.name).actor, when: who(d.name).when });
    }
  }
  let credentials = 0;
  for (const c of o.credentials ?? []) {
    if (!c.created || c.created < o.from || c.thisConnection) continue;
    credentials++;
    rows.push({ severity: c.broad || c.ownerStatus !== 'active' ? 'high' : 'medium', area: c.kind, object: c.name, change: `Created${c.broad ? ', can change things or has every right of its owner' : ''}${c.owner ? `, owner ${c.owner}${c.ownerStatus && c.ownerStatus !== 'active' ? ` (${c.ownerStatus})` : ''}` : ''}`, why: 'A new way to reach the tenant without signing in as an identity', who: c.owner ?? '', when: c.created });
  }
  rows.sort((x, y) => (x.severity === y.severity ? x.area.localeCompare(y.area) || x.object.localeCompare(y.object) : x.severity === 'high' ? -1 : 1));
  return { rows, totals: { high: rows.filter((r) => r.severity === 'high').length, medium: rows.filter((r) => r.severity === 'medium').length, credentials, areas: new Set(rows.map((r) => r.area)).size }, skipped };
}

// ------------------------------------------------------------ risk by person

export interface PersonSignal {
  person: string;
  signal: string;
  from: string;
  weight: number;
}

export interface RiskRow {
  person: string;
  score: number;
  screens: number;
  signals: string[];
}

/** Adds up the signals of the threat screens per person. People seen on several screens come first. */
export function riskByPerson(signals: PersonSignal[]): RiskRow[] {
  const by = new Map<string, { person: string; score: number; from: Set<string>; signals: string[] }>();
  for (const s of signals) {
    const name = s.person.trim();
    if (!name || /^(system|unknown|\?)$/i.test(name)) continue;
    const g = by.get(name.toLowerCase()) ?? { person: name, score: 0, from: new Set<string>(), signals: [] };
    g.score += s.weight;
    g.from.add(s.from);
    if (g.signals.length < 12) g.signals.push(`${s.from}: ${s.signal}`);
    by.set(name.toLowerCase(), g);
  }
  return [...by.values()]
    .map((g) => ({ person: g.person, score: g.score + (g.from.size - 1) * 3, screens: g.from.size, signals: g.signals }))
    .sort((a, b) => b.score - a.score || a.person.localeCompare(b.person));
}
