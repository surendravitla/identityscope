/**
 * 0.23.0: drift, incidents and cleanup. Everything here only reads
 * (GET, POST /search/v1, and the opt-in rule export already approved for
 * the tenant comparison).
 */
import { exportCloudRules } from './cloud-rules.js';
import { snapshot } from './compare.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const refName = (v: unknown) => str(obj(v)['displayName']) ?? str(obj(v)['name']);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const quoteList = (xs: string[]) => xs.map((x) => JSON.stringify(x)).join(' OR ');
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : String((e as Error).message ?? e).split('\n')[0]);
export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

async function searchCount(t: Transport, index: string, query: string): Promise<number> {
  const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query }, includeNested: false } });
  const n = Number(r.headers['x-total-count']);
  return Number.isFinite(n) ? n : Array.isArray(r.data) ? r.data.length : 0;
}

export interface PersonState {
  id: string;
  name: string;
  username?: string;
  active: boolean;
  lifecycle?: string;
  manager?: { id?: string; name?: string };
  attributes: Record<string, unknown>;
}
const personOf = (d: Record<string, unknown>): PersonState => {
  const attrs = obj(d['attributes']);
  const lc = str(attrs['cloudLifecycleState']);
  return { id: String(d['id']), name: String(d['displayName'] ?? d['name'] ?? d['id']), username: str(d['name']), active: d['inactive'] !== true && !LEFT.test(lc ?? ''), lifecycle: lc, manager: d['manager'] ? { id: str(obj(d['manager'])['id']), name: refName(d['manager']) } : undefined, attributes: attrs };
};

export async function peopleById(t: Transport, ids: string[], onProgress?: (m: string) => void): Promise<Map<string, PersonState>> {
  const out = new Map<string, PersonState>();
  const list = [...new Set(ids)].filter((x) => /^[A-Za-z0-9-]+$/.test(x));
  for (let i = 0; i < list.length; i += 100) {
    if (list.length > 200) onProgress?.(`Reading people (${Math.min(i + 100, list.length)} of ${list.length})...`);
    for await (const d of pageSearch(t, ['identities'], `id:(${quoteList(list.slice(i, i + 100))})`, { fields: ['id', 'name', 'displayName', 'inactive', 'attributes', 'manager'], max: 200 })) out.set(String(d['id']), personOf(d));
  }
  return out;
}

/** One provisioning change, as a readable key: operation, source and attribute values. */
function changeOf(r: Record<string, unknown>): { op: string; source: string; detail: string } {
  const op = String(r['op'] ?? '?');
  const source = refName(r['source']) ?? refName(r['provisioningTarget']) ?? '?';
  const detail = arr(r['attributeRequests'])
    .map(obj)
    .map((a) => `${a['op'] ?? ''} ${a['name'] ?? ''}${a['value'] !== undefined ? `=${Array.isArray(a['value']) ? (a['value'] as unknown[]).join('|') : String(a['value'])}` : ''}`.trim())
    .sort()
    .join('; ');
  return { op, source, detail };
}

// ------------------------------------------------------------ mass-change warning

const KINDS: { kind: string; label: string; query: string; op?: RegExp }[] = [
  { kind: 'all', label: 'All provisioning', query: '*' },
  { kind: 'disable', label: 'Accounts disabled', query: 'accountRequests.op:Disable', op: /^disable$/i },
  { kind: 'delete', label: 'Accounts deleted', query: 'accountRequests.op:Delete', op: /^delete$/i },
  { kind: 'create', label: 'Accounts created', query: 'accountRequests.op:Create', op: /^create$/i },
  { kind: 'remove', label: 'Access removed', query: 'accountRequests.attributeRequests.op:Remove' },
];

export interface MassChange {
  days: number;
  series: { kind: string; label: string; daily: { day: string; count: number }[]; usual: number; latest: number; latestDay: string; spike: boolean; bySource: { source: string; count: number }[] }[];
  spikes: number;
  notes: string[];
}

/**
 * Counts provisioning per day for the last days and flags a day whose count
 * is far above the usual (median) level: a bad HR file or transform can
 * disable thousands of accounts overnight.
 */
export async function massChange(t: Transport, o: { now?: Date; days?: number; factor?: number; min?: number; onProgress?: (m: string) => void } = {}): Promise<MassChange> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const factor = o.factor ?? 3;
  const min = o.min ?? 50;
  const notes: string[] = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayList = Array.from({ length: days + 1 }, (_, i) => today - (days - i) * DAY);
  const series: MassChange['series'] = [];
  for (const k of KINDS) {
    o.onProgress?.(`Counting ${k.label.toLowerCase()} per day...`);
    const daily: { day: string; count: number }[] = [];
    for (const d of dayList) {
      const q = `created:[${ymd(d)} TO ${ymd(d + DAY)}}${k.query === '*' ? '' : ` AND ${k.query}`}`;
      daily.push({ day: ymd(d), count: await searchCount(t, 'accountactivities', q) });
    }
    // Today is partial: compare the busier of today and yesterday with the days before.
    const recent = daily.slice(-2);
    const latestEntry = recent.reduce((a, b) => (b.count > a.count ? b : a));
    const usual = median(daily.slice(0, -2).map((x) => x.count));
    const spike = latestEntry.count >= min && latestEntry.count > factor * Math.max(usual, 1);
    series.push({ kind: k.kind, label: k.label, daily, usual, latest: latestEntry.count, latestDay: latestEntry.day, spike, bySource: [] });
  }
  for (const s of series.filter((x) => x.spike)) {
    o.onProgress?.(`Breaking down ${s.label.toLowerCase()} on ${s.latestDay} by source...`);
    const k = KINDS.find((x) => x.kind === s.kind)!;
    const counts = new Map<string, number>();
    const d = Date.parse(s.latestDay);
    for await (const a of pageSearch(t, ['accountactivities'], `created:[${ymd(d)} TO ${ymd(d + DAY)}}${k.query === '*' ? '' : ` AND ${k.query}`}`, { includeNested: true, fields: ['accountRequests', 'sources'], max: 10_000 })) {
      const reqs = arr(a['accountRequests']).map(obj).filter((r) => !k.op || k.op.test(String(r['op'] ?? '')));
      const srcs = reqs.length ? reqs.map((r) => changeOf(r).source) : [String(a['sources'] ?? '?')];
      for (const src of new Set(srcs)) counts.set(src, (counts.get(src) ?? 0) + 1);
    }
    s.bySource = [...counts.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count).slice(0, 20);
  }
  if (series.every((s) => s.daily.every((d) => d.count === 0))) notes.push('No provisioning found in the period, or this sign-in cannot search account activities (needs sp:search:read).');
  else if (series.slice(1).every((s) => s.daily.every((d) => d.count === 0))) notes.push('Only the total could be counted: this tenant does not let search filter on the kind of change.');
  notes.push(`A spike is today or yesterday with at least ${min} changes and more than ${factor} times the usual day (the median of the ${days - 1} days before).`);
  return { days, series, spikes: series.filter((s) => s.spike).length, notes };
}

// ------------------------------------------------------------ provisioning loops

export interface LoopRow {
  person: string;
  source: string;
  op: string;
  change: string;
  times: number;
  first: string;
  last: string;
  lastStatus?: string;
}

export async function provisioningLoops(t: Transport, o: { now?: Date; days?: number; min?: number; max?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; min: number; read: number; rows: LoopRow[]; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const min = o.min ?? 5;
  const max = o.max ?? 100_000;
  const notes: string[] = [];
  const groups = new Map<string, LoopRow>();
  let read = 0;
  o.onProgress?.('Reading provisioning activity...');
  for await (const a of pageSearch(t, ['accountactivities'], `created:>=${ymd(now.getTime() - days * DAY)}`, { includeNested: true, fields: ['recipient', 'accountRequests', 'created', 'status'], max })) {
    read++;
    if (read % 10_000 === 0) o.onProgress?.(`Reading provisioning activity... ${read.toLocaleString('en-US')}`);
    const who = obj(a['recipient']);
    const created = String(a['created'] ?? '');
    for (const r of arr(a['accountRequests']).map(obj)) {
      const c = changeOf(r);
      const key = `${who['id']}|${c.source}|${c.op}|${c.detail}`;
      const g = groups.get(key) ?? { person: String(who['name'] ?? who['id'] ?? '?'), source: c.source, op: c.op, change: c.detail || '(account only)', times: 0, first: created, last: created };
      g.times++;
      if (created < g.first) g.first = created;
      if (created >= g.last) {
        g.last = created;
        g.lastStatus = str(obj(r['result'])['status']) ?? str(a['status']);
      }
      groups.set(key, g);
    }
  }
  if (read >= max) notes.push(`Stopped after ${max.toLocaleString('en-US')} activities; shorten the period for a full count.`);
  const rows = [...groups.values()].filter((g) => g.times >= min).sort((a, b) => b.times - a.times || a.person.localeCompare(b.person));
  notes.push(`The same change for the same person and source sent ${min} or more times in ${days} days. Usually an attribute sync that never sticks, a role or access request ISC keeps re-sending, or a connector that reports success without making the change.`);
  return { days, min, read, rows, notes };
}

// ------------------------------------------------------------ changes made outside ISC

export interface OutsideRow {
  person: string;
  personState: string;
  account: string;
  source: string;
  finding: string;
  /** The last disable or enable ISC itself sent to this account, if any. */
  lastIsc: string;
}

export async function changesOutsideIsc(t: Transport, o: { now?: Date; days?: number; sourceIds: string[]; onProgress?: (m: string) => void }): Promise<{ days: number; rows: OutsideRow[]; totals: { accounts: number; disabledOutside: number; enabledOutside: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  // 0 = everything ISC still has on record (the default): a disable sent months ago must count.
  const days = o.days ?? 0;
  const since = days > 0 ? ` AND created:>=${ymd(now.getTime() - days * DAY)}` : '';
  const span = days > 0 ? `in the last ${days} days` : 'on record';
  const notes: string[] = [];
  const names = new Map<string, string>();
  for await (const s of pageList(t, '/sources/v1', {})) names.set(String(s['id']), String(s['name'] ?? s['id']));
  const accounts: { identityId: string; account: string; source: string; disabled: boolean }[] = [];
  let total = 0;
  for (const id of o.sourceIds) {
    o.onProgress?.(`Reading accounts on ${names.get(id) ?? id}...`);
    for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(id)}` }, { max: 500_000 })) {
      total++;
      const iid = str(a['identityId']) ?? str(obj(a['identity'])['id']);
      if (!iid || a['uncorrelated'] === true) continue;
      accounts.push({ identityId: iid, account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), source: names.get(id) ?? id, disabled: a['disabled'] === true });
    }
  }
  const people = await peopleById(t, accounts.map((a) => a.identityId), o.onProgress);
  // Candidates: disabled accounts of active people, enabled accounts of people who left.
  const cands = accounts.filter((a) => {
    const p = people.get(a.identityId);
    return p && (a.disabled ? p.active : !p.active);
  });
  const capped = cands.slice(0, 3000);
  if (cands.length > capped.length) notes.push(`${cands.length} accounts to check; the first ${capped.length} were checked.`);
  // What ISC itself sent to these accounts in the period.
  const sent = new Map<string, { disable?: string; enable?: string }>();
  const ids = [...new Set(capped.map((c) => c.identityId))];
  for (let i = 0; i < ids.length; i += 50) {
    o.onProgress?.(`Reading what ISC sent (${Math.min(i + 50, ids.length)} of ${ids.length} people)...`);
    for await (const a of pageSearch(t, ['accountactivities'], `recipient.id:(${quoteList(ids.slice(i, i + 50))})${since}`, { includeNested: true, fields: ['recipient', 'accountRequests', 'created'], max: 50_000 })) {
      const rid = String(obj(a['recipient'])['id'] ?? '');
      for (const r of arr(a['accountRequests']).map(obj)) {
        const c = changeOf(r);
        const key = `${rid}|${c.source}`;
        const e = sent.get(key) ?? {};
        const at = String(a['created'] ?? '');
        if (/^disable$/i.test(c.op) && at > (e.disable ?? '')) e.disable = at;
        if (/^enable$/i.test(c.op) && at > (e.enable ?? '')) e.enable = at;
        sent.set(key, e);
      }
    }
  }
  const rows: OutsideRow[] = [];
  for (const c of capped) {
    const p = people.get(c.identityId)!;
    const s = sent.get(`${c.identityId}|${c.source}`) ?? {};
    const last = [s.disable ? `Disable on ${s.disable.slice(0, 10)}` : '', s.enable ? `Enable on ${s.enable.slice(0, 10)}` : ''].filter(Boolean).sort((x, y) => y.slice(-10).localeCompare(x.slice(-10)))[0];
    const base = { person: p.name, personState: p.lifecycle ?? (p.active ? 'active' : 'inactive'), account: c.account, source: c.source, lastIsc: last ?? `Nothing ${span}` };
    if (c.disabled && !s.disable) rows.push({ ...base, finding: `Disabled, but ISC has sent no disable ${span}` });
    else if (c.disabled && s.enable && s.enable > s.disable!) rows.push({ ...base, finding: `Disabled again after ISC enabled it on ${s.enable.slice(0, 10)}` });
    else if (!c.disabled && s.disable && (!s.enable || s.enable < s.disable)) rows.push({ ...base, finding: `Enabled again after ISC disabled it on ${s.disable.slice(0, 10)}` });
  }
  rows.sort((a, b) => a.finding.localeCompare(b.finding) || a.person.localeCompare(b.person));
  notes.push(days > 0 ? `Based on the account state from the last aggregation and what ISC sent in the last ${days} days. A disable ISC sent before that also shows as “sent no disable”: choose “All history” to rule that out.` : 'Based on the account state from the last aggregation and every disable and enable ISC still has on record for these people. A disable older than the history ISC keeps, or an account that was already disabled when ISC first read it, also shows here.');
  return { days, rows, totals: { accounts: total, disabledOutside: rows.filter((r) => r.finding.startsWith('Disabled')).length, enabledOutside: rows.filter((r) => r.finding.startsWith('Enabled')).length }, notes };
}

// ------------------------------------------------------------ leaver removal times

export interface LeaverRow {
  person: string;
  lifecycle?: string;
  started?: string;
  startedBy: string;
  accounts: number;
  doneWithin: number;
  slowestHours: number | null;
  stillEnabled: string[];
  late: boolean;
}

export async function leaverRemovalTimes(t: Transport, o: { now?: Date; days?: number; limitHours?: number; max?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; limitHours: number; rows: LeaverRow[]; totals: { leavers: number; late: number; stillEnabled: number; medianHours: number | null }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 30;
  const limitHours = o.limitHours ?? 24;
  const since = ymd(now.getTime() - days * DAY);
  const notes: string[] = [];
  o.onProgress?.('Finding leavers...');
  const leavers: { p: PersonState; accounts: { source: string; disabled: boolean }[] }[] = [];
  for await (const d of pageSearch(t, ['identities'], `modified:>=${since}`, { includeNested: true, fields: ['id', 'name', 'displayName', 'inactive', 'attributes', 'accounts', 'manager'], max: 200_000 })) {
    const p = personOf(d);
    if (p.active) continue;
    const accts = arr(d['accounts']).map(obj).filter((a) => !/^(true)$/i.test(String(obj(a['source'])['authoritative'] ?? '')));
    leavers.push({ p, accounts: accts.map((a) => ({ source: refName(a['source']) ?? '?', disabled: a['disabled'] === true })) });
  }
  const max = o.max ?? 500;
  if (leavers.length > max) notes.push(`${leavers.length} leavers changed in the period; the first ${max} were checked.`);
  const rows: LeaverRow[] = [];
  const hoursAll: number[] = [];
  for (const [i, l] of leavers.slice(0, max).entries()) {
    if (i % 20 === 0) o.onProgress?.(`Timing removals (${i + 1} of ${Math.min(max, leavers.length)} leavers)...`);
    let start: string | undefined;
    let startedBy = 'first disable ISC sent';
    if (l.p.username) {
      for await (const e of pageSearch(t, ['events'], `target.name:${JSON.stringify(l.p.username)} AND created:>=${since}`, { fields: ['name', 'created', 'target'], max: 500 })) {
        if (/lifecycle/i.test(String(e['name'] ?? '')) && (!start || String(e['created']) < start)) {
          start = String(e['created']);
          startedBy = 'lifecycle state change';
        }
      }
    }
    const done = new Map<string, string>();
    let firstDisable: string | undefined;
    for await (const a of pageSearch(t, ['accountactivities'], `recipient.id:${JSON.stringify(l.p.id)} AND created:>=${since}`, { includeNested: true, fields: ['accountRequests', 'created', 'modified', 'status'], max: 500 })) {
      for (const r of arr(a['accountRequests']).map(obj)) {
        const c = changeOf(r);
        if (!/^(disable|delete)$/i.test(c.op)) continue;
        const at = String(a['created'] ?? '');
        if (!firstDisable || at < firstDisable) firstDisable = at;
        const ok = !/fail|error/i.test(String(obj(r['result'])['status'] ?? a['status'] ?? ''));
        const fin = String(a['modified'] ?? a['created'] ?? '');
        if (ok && (!done.has(c.source) || fin < done.get(c.source)!)) done.set(c.source, fin);
      }
    }
    start = start ?? firstDisable;
    const hours = [...done.values()].map((f) => (start ? Math.max(0, (Date.parse(f) - Date.parse(start)) / 3_600_000) : NaN)).filter(Number.isFinite);
    const slowest = hours.length ? Math.round(Math.max(...hours) * 10) / 10 : null;
    hoursAll.push(...hours);
    const stillEnabled = l.accounts.filter((a) => !a.disabled).map((a) => a.source);
    rows.push({ person: l.p.name, lifecycle: l.p.lifecycle, started: start, startedBy: start ? startedBy : 'nothing found', accounts: l.accounts.length, doneWithin: hours.filter((h) => h <= limitHours).length, slowestHours: slowest, stillEnabled, late: (slowest ?? 0) > limitHours || stillEnabled.length > 0 });
  }
  rows.sort((a, b) => Number(b.late) - Number(a.late) || (b.slowestHours ?? -1) - (a.slowestHours ?? -1));
  const m = hoursAll.length ? Math.round(median(hoursAll) * 10) / 10 : null;
  notes.push('Start: the lifecycle state change event when ISC recorded one, otherwise the first disable ISC sent. End: when each source confirmed the disable. Accounts on the authoritative source are left out.');
  return { days, limitHours, rows, totals: { leavers: rows.length, late: rows.filter((r) => r.late).length, stillEnabled: rows.filter((r) => r.stillEnabled.length).length, medianHours: m }, notes };
}

// ------------------------------------------------------------ rule usage

export interface RuleRow {
  rule: string;
  kind: 'Connector rule' | 'Cloud rule' | 'Rule (kind unknown)';
  usedBy: string[];
  finding?: string;
}

export async function ruleUsage(t: Transport, o: { cloudRules?: boolean; onProgress?: (m: string) => void } = {}): Promise<{ rows: RuleRow[]; totals: { rules: number; unused: number; missing: number }; notes: string[] }> {
  const notes: string[] = [];
  o.onProgress?.('Finding where rules are used...');
  const uses = await snapshot(t, 'ruleUsage');
  const known = new Map<string, RuleRow['kind']>();
  try {
    for await (const r of pageList(t, '/connector-rules/v1', {})) known.set(String(r['name']), 'Connector rule');
  } catch (e) {
    notes.push(`Connector rules could not be listed (${reason(e)}).`);
  }
  if (o.cloudRules) {
    try {
      for (const name of (await exportCloudRules(t, { onProgress: o.onProgress })).keys()) if (!known.has(name)) known.set(name, 'Cloud rule');
    } catch (e) {
      notes.push(`Cloud rules could not be exported (${reason(e)}), so unused cloud rules are not listed.`);
    }
  } else notes.push('Cloud rules can only be listed with an SP-Config export: turn it on to also find unused cloud rules.');
  const rows: RuleRow[] = [];
  for (const [rule, v] of uses) {
    const usedBy = arr(obj(v)['usedBy']).map(String);
    const kind = known.get(rule) ?? 'Rule (kind unknown)';
    rows.push({ rule, kind, usedBy, finding: known.size && !known.has(rule) && (o.cloudRules || kind !== 'Rule (kind unknown)') ? 'Used, but no rule with this name exists' : undefined });
  }
  for (const [rule, kind] of known) if (!uses.has(rule)) rows.push({ rule, kind, usedBy: [], finding: 'Not used anywhere IdentityScope can see' });
  rows.sort((a, b) => Number(!!b.finding) - Number(!!a.finding) || a.rule.localeCompare(b.rule));
  notes.push('Looked in sources (connector settings), provisioning policies, transforms, identity profiles and identity attributes. Rules called from other rules or from workflows are not seen.');
  return { rows, totals: { rules: rows.length, unused: rows.filter((r) => r.finding?.startsWith('Not used')).length, missing: rows.filter((r) => r.finding?.startsWith('Used, but')).length }, notes };
}

// ------------------------------------------------------------ attribute sync drift

export interface DriftRow {
  person: string;
  account: string;
  identityAttribute: string;
  accountAttribute: string;
  inIsc: string;
  onAccount: string;
}

const flat = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(flat).join('|') : typeof v === 'object' ? (refName(v) ?? JSON.stringify(v)) : String(v)).trim();

export async function attributeSyncDrift(t: Transport, o: { sourceId: string; now?: Date; days?: number; maxRows?: number; onProgress?: (m: string) => void }): Promise<{ source: string; mappings: { identityAttribute: string; accountAttribute: string }[]; rows: DriftRow[]; totals: { accounts: number; compared: number; drifted: number; failedSyncs: number }; failedSyncs: { when: string; person: string; detail: string }[]; notes: string[] }> {
  const notes: string[] = [];
  let source = o.sourceId;
  for await (const s of pageList(t, '/sources/v1', {})) if (s['id'] === o.sourceId) source = String(s['name'] ?? source);
  o.onProgress?.(`Reading the attribute sync settings of ${source}...`);
  let cfg;
  try {
    cfg = await t.request({ method: 'GET', path: `/sources/v1/${encodeURIComponent(o.sourceId)}/attribute-sync-config`, experimental: true });
  } catch (e) {
    const st = (e as { status?: number }).status;
    if (st === 404 || st === 400) throw Object.assign(new Error(`${source} has no attribute sync settings: its connector does not support attribute sync, or none is set up.`), { status: 400 });
    if (st === 403) throw Object.assign(new Error('Reading attribute sync settings needs an ORG_ADMIN or HELPDESK token with idn:attr-sync-source-config:read.'), { status: 403 });
    throw e;
  }
  const mappings = arr(obj(cfg.data)['attributes'])
    .map(obj)
    .filter((a) => a['enabled'] === true && str(a['name']) && str(a['target']))
    .map((a) => ({ identityAttribute: String(a['name']), accountAttribute: String(a['target']) }));
  const rows: DriftRow[] = [];
  let accounts = 0;
  let compared = 0;
  if (!mappings.length) notes.push(`Attribute sync is not turned on for any attribute on ${source}.`);
  else {
    const accts: { identityId: string; account: string; attrs: Record<string, unknown> }[] = [];
    o.onProgress?.(`Reading accounts on ${source}...`);
    for await (const a of pageList(t, '/accounts/v1', { filters: `sourceId eq ${JSON.stringify(o.sourceId)}` }, { max: 500_000 })) {
      accounts++;
      const iid = str(a['identityId']) ?? str(obj(a['identity'])['id']);
      if (iid && a['uncorrelated'] !== true && a['disabled'] !== true) accts.push({ identityId: iid, account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), attrs: obj(a['attributes']) });
    }
    const people = await peopleById(t, accts.map((a) => a.identityId), o.onProgress);
    const get = (attrs: Record<string, unknown>, name: string) => attrs[name] ?? attrs[Object.keys(attrs).find((k) => k.toLowerCase() === name.toLowerCase()) ?? ''];
    // A target attribute that no account has a value for is not aggregated (not in the account schema): comparing it would flag everyone.
    const notRead = mappings.filter((m) => accts.length > 0 && accts.every((a) => !flat(get(a.attrs, m.accountAttribute))));
    if (notRead.length) notes.push(`No account has a value for ${notRead.map((m) => m.accountAttribute).join(', ')}: probably not in the account schema, so ISC cannot read it back. Left out of the comparison.`);
    const usable = mappings.filter((m) => !notRead.includes(m));
    for (const a of accts) {
      const p = people.get(a.identityId);
      if (!p || !p.active) continue;
      for (const m of usable) {
        const want = m.identityAttribute === 'manager' ? flat(p.manager?.name) : flat(get(p.attributes, m.identityAttribute));
        const have = flat(get(a.attrs, m.accountAttribute));
        compared++;
        if (want === have || (!want && !have)) continue;
        if (want.toLowerCase() === have.toLowerCase()) continue;
        rows.push({ person: p.name, account: a.account, identityAttribute: m.identityAttribute, accountAttribute: m.accountAttribute, inIsc: want, onAccount: have });
      }
    }
    if (mappings.some((m) => /manager/i.test(m.identityAttribute))) notes.push('Manager is compared by display name; sources that store a DN or ID for the manager show as different. Check those by hand.');
  }
  const failedSyncs: { when: string; person: string; detail: string }[] = [];
  try {
    for await (const e of pageSearch(t, ['events'], `attributes.interface:"attribute sync" AND status:FAILED AND created:>=${ymd((o.now ?? new Date()).getTime() - (o.days ?? 14) * DAY)}`, { fields: ['created', 'target', 'name', 'attributes'], max: 2000 })) {
      const at = obj(e['attributes']);
      if (str(at['sourceName']) && at['sourceName'] !== source) continue;
      failedSyncs.push({ when: String(e['created'] ?? ''), person: String(obj(e['target'])['name'] ?? '?'), detail: String(at['errors'] ?? at['error'] ?? e['name'] ?? '') });
    }
  } catch (e) {
    notes.push(`Failed attribute syncs could not be searched (${reason(e)}).`);
  }
  const maxRows = o.maxRows ?? 20_000;
  if (rows.length > maxRows) notes.push(`${rows.length} differences; the first ${maxRows} are listed.`);
  notes.push('Compares what ISC holds for active people with the account values from the last aggregation. A difference that disappears after the next aggregation was only waiting to be read back.');
  return { source, mappings, rows: rows.slice(0, maxRows), totals: { accounts, compared, drifted: rows.length, failedSyncs: failedSyncs.length }, failedSyncs, notes };
}

// ------------------------------------------------------------ deleted access items

export async function deletedAccessItems(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: { when: string; item: string; type: string; by: string; event: string }[]; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 90;
  const notes: string[] = [];
  const rows: { when: string; item: string; type: string; by: string; event: string }[] = [];
  o.onProgress?.('Searching audit events for deletions...');
  const take = (e: Record<string, unknown>) => {
    const name = String(e['name'] ?? '');
    const tech = String(e['technicalName'] ?? '');
    const type = /role/i.test(`${name} ${tech}`) ? 'Role' : /access.?profile/i.test(`${name} ${tech}`) ? 'Access profile' : /entitlement/i.test(`${name} ${tech}`) ? 'Entitlement' : '';
    if (!type || /fail/i.test(`${e['status'] ?? ''} ${name}`)) return;
    // Only deletions of the item itself. “Remove Role Passed”, “Remove Entitlement Passed” and the like
    // record access taken away from one person (the target is the person), not a deleted item.
    if (!/delet/i.test(`${name} ${tech}`)) return;
    if (/(assign|grant|member|request|revoke|remov)/i.test(`${name} ${tech}`)) return;
    const at = obj(e['attributes']);
    rows.push({ when: String(e['created'] ?? ''), item: String(obj(e['target'])['name'] ?? at['name'] ?? at['objectName'] ?? '?'), type, by: String(obj(e['actor'])['name'] ?? '?'), event: name });
  };
  const fields = ['created', 'name', 'technicalName', 'target', 'actor', 'type', 'attributes', 'status'];
  const since = `created:>=${ymd(now.getTime() - days * DAY)}`;
  try {
    for await (const e of pageSearch(t, ['events'], `${since} AND (operation:DELETE OR name:Delete*)`, { fields, max: 20_000 })) take(e);
  } catch (e) {
    if ((e as { status?: number }).status !== 400) throw e;
    rows.length = 0;
    for await (const e2 of pageSearch(t, ['events'], `${since} AND operation:DELETE`, { fields, max: 20_000 })) take(e2);
  }
  rows.sort((a, b) => b.when.localeCompare(a.when));
  notes.push('From ISC audit events. ISC does not keep who held an item once it is deleted; for roles and access profiles, the account activity right after the deletion shows the removals (open the person in Lookup). Entitlements removed from a source by aggregation are not audit events and do not show here. Access taken away from a person (“Remove Role Passed” and similar events) is not a deletion and is left out; it is in the person’s timeline in Lookup.');
  return { days, rows, notes };
}

// ------------------------------------------------------------ approvals waiting on governance groups

export async function groupApprovals(t: Transport, o: { now?: Date; onProgress?: (m: string) => void } = {}): Promise<{ rows: { group: string; request: string; requestedFor: string; waitingDays: number | null; members: number; activeMembers: number; leftMembers: string[] }[]; totals: { pending: number; groups: number; noActiveMember: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const notes: string[] = [];
  const pending: { groupId: string; group: string; request: string; requestedFor: string; created?: string }[] = [];
  o.onProgress?.('Reading pending approvals...');
  for await (const r of pageList(t, '/access-request-status/v1', { 'request-state': 'EXECUTING' }, { max: 50_000 })) {
    for (const a of arr(r['approvalDetails']).map(obj)) {
      const owner = obj(a['currentOwner']);
      if (String(a['status'] ?? '').toUpperCase() !== 'PENDING' || !/GOVERNANCE_GROUP/i.test(String(owner['type'] ?? a['scheme'] ?? ''))) continue;
      pending.push({ groupId: String(owner['id'] ?? ''), group: String(owner['name'] ?? owner['id'] ?? '?'), request: String(r['name'] ?? '?'), requestedFor: refName(r['requestedFor']) ?? '?', created: str(r['created']) });
    }
  }
  const members = new Map<string, { id: string; name: string }[]>();
  for (const gid of new Set(pending.map((p) => p.groupId).filter((x) => /^[A-Za-z0-9-]+$/.test(x)))) {
    o.onProgress?.('Reading governance group members...');
    const list: { id: string; name: string }[] = [];
    try {
      for await (const m of pageList(t, `/workgroups/v1/${gid}/members`, {})) list.push({ id: String(m['id']), name: String(m['name'] ?? m['id']) });
    } catch (e) {
      notes.push(`Members of one group could not be read (${reason(e)}).`);
    }
    members.set(gid, list);
  }
  const people = await peopleById(t, [...members.values()].flat().map((m) => m.id), o.onProgress);
  const rows = pending.map((p) => {
    const ms = members.get(p.groupId) ?? [];
    const left = ms.filter((m) => !people.get(m.id)?.active).map((m) => people.get(m.id)?.name ?? m.name);
    const created = p.created ? Date.parse(p.created) : NaN;
    return { group: p.group, request: p.request, requestedFor: p.requestedFor, waitingDays: Number.isFinite(created) ? Math.floor((now.getTime() - created) / DAY) : null, members: ms.length, activeMembers: ms.length - left.length, leftMembers: left };
  });
  rows.sort((a, b) => a.activeMembers - b.activeMembers || (b.waitingDays ?? 0) - (a.waitingDays ?? 0));
  if (!pending.length) notes.push('No pending approvals assigned to a governance group (or this sign-in only sees its own requests; an org admin sees everyone’s).');
  return { rows, totals: { pending: rows.length, groups: members.size, noActiveMember: rows.filter((r) => r.activeMembers === 0).length }, notes };
}

// ------------------------------------------------------------ entitlement owners

export async function entitlementOwners(t: Transport, o: { maxCount?: number; onProgress?: (m: string) => void } = {}): Promise<{ owners: { owner: string; ownerState: string; entitlements: number; holders: number }[]; rows: { owner: string; entitlement: string; source: string; privileged: boolean; holders: number | null }[]; notes: string[] }> {
  const notes: string[] = [];
  o.onProgress?.('Reading entitlements with an owner...');
  const owned: { id: string; owner: string; ownerId?: string; entitlement: string; source: string; privileged: boolean }[] = [];
  for await (const e of pageList(t, '/entitlements/v1', {}, { max: 500_000 })) {
    const ow = obj(e['owner']);
    if (!ow['id'] && !ow['name']) continue;
    owned.push({ id: String(e['id']), owner: String(ow['name'] ?? ow['id']), ownerId: str(ow['id']), entitlement: String(e['name'] ?? e['value'] ?? e['id']), source: refName(e['source']) ?? '?', privileged: e['privileged'] === true });
  }
  const maxCount = o.maxCount ?? 3000;
  if (owned.length > maxCount) notes.push(`${owned.length} owned entitlements; holders were counted for the first ${maxCount}.`);
  const rows = [];
  for (const [i, e] of owned.entries()) {
    if (i % 50 === 0) o.onProgress?.(`Counting holders (${i + 1} of ${Math.min(owned.length, maxCount)})...`);
    let holders: number | null = null;
    if (i < maxCount && /^[\w-]+$/.test(e.id)) holders = await searchCount(t, 'identities', `@access(id:"${e.id}")`).catch(() => null);
    rows.push({ owner: e.owner, entitlement: e.entitlement, source: e.source, privileged: e.privileged, holders });
  }
  const people = await peopleById(t, owned.map((e) => e.ownerId ?? '').filter(Boolean), o.onProgress);
  const byOwner = new Map<string, { owner: string; ownerState: string; entitlements: number; holders: number }>();
  for (const [i, e] of owned.entries()) {
    const p = e.ownerId ? people.get(e.ownerId) : undefined;
    const g = byOwner.get(e.owner) ?? { owner: e.owner, ownerState: p ? (p.active ? 'active' : p.lifecycle ?? 'inactive') : 'not found', entitlements: 0, holders: 0 };
    g.entitlements++;
    g.holders += rows[i]!.holders ?? 0;
    byOwner.set(e.owner, g);
  }
  rows.sort((a, b) => a.owner.localeCompare(b.owner) || (b.holders ?? 0) - (a.holders ?? 0));
  notes.push('Each owner can be given their own list (filter by owner, then download). The names of the holders are in the Entitlement holders report.');
  return { owners: [...byOwner.values()].sort((a, b) => Number(a.ownerState === 'active') - Number(b.ownerState === 'active') || b.holders - a.holders), rows, notes };
}

// ------------------------------------------------------------ people whose manager left

export async function managerLeft(t: Transport, o: { query?: string; onProgress?: (m: string) => void } = {}): Promise<{ rows: { person: string; lifecycle?: string; profile?: string; manager: string; managerState: string }[]; totals: { people: number; managerLeft: number }; notes: string[] }> {
  o.onProgress?.('Reading people and their managers...');
  const people: (PersonState & { profile?: string })[] = [];
  for await (const d of pageSearch(t, ['identities'], o.query?.trim() || '*', { fields: ['id', 'name', 'displayName', 'inactive', 'attributes', 'manager', 'identityProfile'], max: 500_000 })) people.push({ ...personOf(d), profile: refName(d['identityProfile']) });
  const byId = new Map(people.map((p) => [p.id, p]));
  const missing = people.filter((p) => p.active && p.manager?.id && !byId.has(p.manager.id)).map((p) => p.manager!.id!);
  const more = o.query?.trim() ? await peopleById(t, missing, o.onProgress) : new Map<string, PersonState>();
  const rows = [];
  for (const p of people) {
    if (!p.active || !p.manager?.id) continue;
    const m = byId.get(p.manager.id) ?? more.get(p.manager.id);
    if (m && m.active) continue;
    rows.push({ person: p.name, lifecycle: p.lifecycle, profile: p.profile, manager: m?.name ?? p.manager.name ?? p.manager.id, managerState: m ? m.lifecycle ?? 'inactive' : 'not in ISC' });
  }
  rows.sort((a, b) => a.manager.localeCompare(b.manager) || a.person.localeCompare(b.person));
  return { rows, totals: { people: people.filter((p) => p.active).length, managerLeft: rows.length }, notes: ['Approvals and reviews that go to the manager reach nobody for these people. Contractors without a working sponsor show here too; narrow with a search such as attributes.employeeType:contractor.'] };
}
