/**
 * Threat signals: things in ISC's own records that deserve a second look.
 * They are signals, not proof of an attack, and they are read when asked,
 * not watched in real time. Read-only (GET and POST /search/v1).
 *
 * Only documented fields are used: an event's type, status, actor, target and
 * time; account activity; and access request approvals. Event names are shown
 * as ISC wrote them and never interpreted.
 */
import { peopleById } from './operations-watch.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const LEFT = /inactive|terminat|disabled|leaver|deleted/i;
const quoteList = (xs: string[]) => xs.map((x) => JSON.stringify(x)).join(' OR ');

/** Looks people up by username: are they still here? */
async function stateByUsername(t: Transport, names: string[], onProgress?: (m: string) => void): Promise<Map<string, { name: string; active: boolean; state?: string }>> {
  const out = new Map<string, { name: string; active: boolean; state?: string }>();
  const list = [...new Set(names)].filter((n) => n && !/^(system|unknown)$/i.test(n)).slice(0, 5000);
  for (let i = 0; i < list.length; i += 50) {
    if (list.length > 200) onProgress?.(`Checking who is still here (${Math.min(i + 50, list.length)} of ${list.length})...`);
    for await (const d of pageSearch(t, ['identities'], `name:(${quoteList(list.slice(i, i + 50))})`, { fields: ['id', 'name', 'displayName', 'inactive', 'attributes.cloudLifecycleState'], max: 200 })) {
      const lc = str(obj(d['attributes'])['cloudLifecycleState']);
      out.set(String(d['name']), { name: String(d['displayName'] ?? d['name']), active: d['inactive'] !== true && !LEFT.test(lc ?? ''), state: lc ?? (d['inactive'] === true ? 'inactive' : undefined) });
    }
  }
  return out;
}

// ------------------------------------------------------------ sign-in signals

export interface SignInRow {
  person: string;
  username: string;
  state: string;
  failed: number;
  passed: number;
  worstDay: string;
  worstDayFailed: number;
  addresses: number | null;
  lastFailed?: string;
  signals: string[];
}

export async function signInSignals(t: Transport, o: { now?: Date; days?: number; minFailed?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: SignInRow[]; byAddress: { address: string; people: number; failed: number }[]; totals: { events: number; failed: number; people: number; flagged: number; leaversSignedIn: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const minFailed = o.minFailed ?? 10;
  const notes: string[] = [];
  // Kept per person and day, so millions of events need little memory: the failure count, the
  // times of the first five failures, and the latest successful sign-in.
  interface DayAgg { f: number; first5: string[]; lastPass: string }
  interface Agg { failed: number; passed: number; perDay: Map<string, DayAgg>; ips: Set<string>; lastFailed?: string }
  const by = new Map<string, Agg>();
  const ipAgg = new Map<string, { people: Set<string>; failed: number }>();
  let events = 0;
  let failedAll = 0;
  let sawIp = false;
  o.onProgress?.('Reading sign-in events...');
  for await (const e of pageSearch(t, ['events'], `type:AUTH AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'status', 'actor', 'target', 'attributes', 'name'], max: 5_000_000 })) {
    events++;
    if (events % 20_000 === 0) o.onProgress?.(`Reading sign-in events... ${events.toLocaleString('en-US')}`);
    const who = str(obj(e['actor'])['name']) ?? str(obj(e['target'])['name']);
    if (!who) continue;
    const attrs = obj(e['attributes']);
    const failed = /fail|error|denied/i.test(`${e['status'] ?? ''} ${e['name'] ?? ''}`);
    const at = String(e['created'] ?? '');
    const ip = str(attrs['hostName']) ?? str(attrs['ipAddress']) ?? str(attrs['sourceIp']) ?? str(attrs['clientIp']) ?? str(attrs['host']);
    const g: Agg = by.get(who) ?? { failed: 0, passed: 0, perDay: new Map<string, DayAgg>(), ips: new Set<string>() };
    const d = at.slice(0, 10);
    const pd = g.perDay.get(d) ?? { f: 0, first5: [], lastPass: '' };
    if (failed) {
      g.failed++;
      failedAll++;
      pd.f++;
      pd.first5.push(at);
      pd.first5.sort();
      if (pd.first5.length > 5) pd.first5.length = 5;
      if (at > (g.lastFailed ?? '')) g.lastFailed = at;
    } else {
      g.passed++;
      if (at > pd.lastPass) pd.lastPass = at;
    }
    g.perDay.set(d, pd);
    if (ip) {
      sawIp = true;
      if (g.ips.size < 200) g.ips.add(ip);
      if (failed) {
        const a = ipAgg.get(ip) ?? { people: new Set<string>(), failed: 0 };
        if (a.people.size < 5000) a.people.add(who);
        a.failed++;
        ipAgg.set(ip, a);
      }
    }
    by.set(who, g);
  }
  const state = await stateByUsername(t, [...by.keys()], o.onProgress).catch(() => new Map<string, { name: string; active: boolean; state?: string }>());
  const rows: SignInRow[] = [];
  let leaversSignedIn = 0;
  for (const [username, g] of by) {
    const worst = [...g.perDay.entries()].sort((a, b) => b[1].f - a[1].f)[0];
    const st = state.get(username);
    const signals: string[] = [];
    if (worst && worst[1].f >= minFailed) signals.push(`${worst[1].f} failed sign-ins on ${worst[0]}`);
    if ([...g.perDay.values()].some((d) => d.first5.length === 5 && d.lastPass > d.first5[4]!)) signals.push('Signed in after 5 or more failures the same day');
    if (st && !st.active && g.passed > 0) {
      signals.push(`Signed in although the identity has left (${st.state ?? 'inactive'})`);
      leaversSignedIn++;
    } else if (st && !st.active && g.failed > 0) signals.push(`Sign-in attempts on an identity who has left (${st.state ?? 'inactive'})`);
    if (!signals.length) continue;
    rows.push({ person: st?.name ?? username, username, state: st ? (st.active ? 'active' : st.state ?? 'inactive') : 'not found in ISC', failed: g.failed, passed: g.passed, worstDay: worst?.[0] ?? '', worstDayFailed: worst?.[1].f ?? 0, addresses: sawIp ? g.ips.size : null, lastFailed: g.lastFailed, signals });
  }
  rows.sort((a, b) => b.signals.length - a.signals.length || b.failed - a.failed);
  const byAddress = [...ipAgg.entries()].filter(([, a]) => a.people.size >= 5).map(([address, a]) => ({ address, people: a.people.size, failed: a.failed })).sort((a, b) => b.people - a.people).slice(0, 100);
  if (!events) notes.push(`No sign-in events in the last ${days} days: people sign in through your identity provider and ISC records nothing, or this sign-in cannot search events.`);
  if (events && !sawIp) notes.push('The sign-in events on this tenant carry no network address, so “one address trying many identities” cannot be shown.');
  notes.push('Sign-ins to ISC itself, from ISC’s audit events. These are signals to look into, not proof of an attack. Sign-ins handled by a separate identity provider show up there, not here.');
  return { days, rows, byAddress, totals: { events, failed: failedAll, people: by.size, flagged: rows.length, leaversSignedIn }, notes };
}

// ------------------------------------------------------------ self-approvals

export async function selfApprovals(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; rows: { when: string; access: string; requestedFor: string; requestedBy: string; approver: string; kind: string; state: string }[]; totals: { requests: number; approvedSteps: number; selfApproved: number; requesterApproved: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 90;
  const since = now.getTime() - days * DAY;
  const rows = [];
  const totals = { requests: 0, approvedSteps: 0, selfApproved: 0, requesterApproved: 0 };
  o.onProgress?.('Reading access requests and their approvals...');
  for await (const r of pageList(t, '/access-request-status/v1', {}, { max: 500_000 })) {
    const created = Date.parse(String(r['created'] ?? ''));
    if (!Number.isFinite(created) || created < since) continue;
    totals.requests++;
    const forId = str(obj(r['requestedFor'])['id']);
    const byId = str(obj(r['requester'])['id']);
    for (const a of arr(r['approvalDetails']).map(obj)) {
      if (String(a['status'] ?? '').toUpperCase() !== 'APPROVED') continue;
      totals.approvedSteps++;
      const ap = obj(a['currentOwner']);
      const apId = str(ap['id']);
      if (!apId || String(ap['type'] ?? 'IDENTITY').toUpperCase() !== 'IDENTITY') continue;
      const own = apId === forId;
      const requester = !own && apId === byId && byId !== forId;
      if (!own && !requester) continue;
      if (own) totals.selfApproved++;
      else totals.requesterApproved++;
      rows.push({ when: String(a['modified'] ?? r['created'] ?? ''), access: String(r['name'] ?? '?'), requestedFor: String(obj(r['requestedFor'])['name'] ?? forId ?? '?'), requestedBy: String(obj(r['requester'])['name'] ?? byId ?? '?'), approver: String(ap['name'] ?? apId), kind: own ? 'Approved their own access' : 'Requested it for someone else and approved it', state: String(r['state'] ?? '') });
    }
  }
  rows.sort((a, b) => b.when.localeCompare(a.when));
  const notes = ['An approval counts when the identity who approved is the identity who gets the access, or the identity who asked for it on someone’s behalf. Approvals by a governance group are not attributed to a member here.'];
  if (!totals.requests) notes.unshift(`ISC returned no access requests for the last ${days} days (or this sign-in only sees its own; an org admin’s token sees everyone’s).`);
  return { days, rows, totals, notes };
}

// ------------------------------------------------------------ admin activity

const ADMIN_TYPES = ['SYSTEM_CONFIG', 'SOURCE_MANAGEMENT', 'USER_MANAGEMENT', 'ACCESS_ITEM'];

export async function adminActivity(t: Transport, o: { now?: Date; days?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; actors: { actor: string; state: string; changes: number; kinds: string; last: string; signals: string[] }[]; events: { when: string; actor: string; event: string; target: string; type: string }[]; more: number; totals: { events: number; actors: number; byLeavers: number; unknownActors: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const notes: string[] = [];
  const by = new Map<string, { changes: number; kinds: Map<string, number>; last: string }>();
  const events: { when: string; actor: string; event: string; target: string; type: string }[] = [];
  let n = 0;
  let more = 0;
  o.onProgress?.('Reading configuration and administration events...');
  for await (const e of pageSearch(t, ['events'], `type:(${ADMIN_TYPES.join(' OR ')}) AND created:>=${ymd(now.getTime() - days * DAY)}`, { fields: ['created', 'name', 'type', 'status', 'actor', 'target'], max: 1_000_000 })) {
    const actor = str(obj(e['actor'])['name']) ?? 'unknown';
    if (/^system$/i.test(actor)) continue;
    n++;
    if (n % 20_000 === 0) o.onProgress?.(`Reading configuration and administration events... ${n.toLocaleString('en-US')}`);
    const type = String(e['type'] ?? '');
    const g = by.get(actor) ?? { changes: 0, kinds: new Map<string, number>(), last: '' };
    g.changes++;
    g.kinds.set(type, (g.kinds.get(type) ?? 0) + 1);
    const when = String(e['created'] ?? '');
    if (when > g.last) g.last = when;
    by.set(actor, g);
    if (events.length < 20_000) events.push({ when, actor, event: String(e['name'] ?? ''), target: String(obj(e['target'])['name'] ?? ''), type });
    else more++;
  }
  const state = await stateByUsername(t, [...by.keys()], o.onProgress).catch(() => new Map<string, { name: string; active: boolean; state?: string }>());
  const label: Record<string, string> = { SYSTEM_CONFIG: 'tenant settings', SOURCE_MANAGEMENT: 'sources', USER_MANAGEMENT: 'users and admins', ACCESS_ITEM: 'roles and access' };
  const actors = [...by.entries()].map(([actor, g]) => {
    const st = state.get(actor);
    const signals: string[] = [];
    if (st && !st.active) signals.push(`Made changes although the identity has left (${st.state ?? 'inactive'})`);
    if (!st) signals.push('Not an identity in ISC: an API client, a token, or a deleted identity');
    return { actor: st?.name ?? actor, state: st ? (st.active ? 'active' : st.state ?? 'inactive') : 'not an identity in ISC', changes: g.changes, kinds: [...g.kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${label[k] ?? k} ${c}`).join(', '), last: g.last, signals };
  });
  actors.sort((a, b) => b.signals.length - a.signals.length || b.changes - a.changes);
  events.sort((a, b) => b.when.localeCompare(a.when));
  if (!n) notes.push(`No administration events by people in the last ${days} days, or this sign-in cannot search events.`);
  notes.push('Who changed tenant settings, sources, users and access items, from ISC audit events. Changes ISC made itself (actor “system”) are left out. Event names are shown as ISC wrote them.');
  return { days, actors, events, more, totals: { events: n, actors: actors.length, byLeavers: actors.filter((a) => a.signals.some((s) => s.startsWith('Made changes although'))).length, unknownActors: actors.filter((a) => a.state === 'not an identity in ISC').length }, notes };
}

// ------------------------------------------------------------ access spikes per person

export async function accessSpikes(t: Transport, o: { now?: Date; days?: number; min?: number; onProgress?: (m: string) => void } = {}): Promise<{ days: number; min: number; rows: { person: string; personState: string; day: string; added: number; sources: string; requestedBy: string; examples: string }[]; totals: { activities: number; people: number; flagged: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 7;
  const min = o.min ?? 15;
  const notes: string[] = [];
  const by = new Map<string, { id: string; person: string; day: string; added: number; sources: Set<string>; by: Set<string>; examples: string[] }>();
  let n = 0;
  o.onProgress?.('Reading what was added to whom...');
  for await (const a of pageSearch(t, ['accountactivities'], `created:>=${ymd(now.getTime() - days * DAY)}`, { includeNested: true, fields: ['created', 'recipient', 'requester', 'accountRequests'], max: 1_000_000 })) {
    n++;
    if (n % 20_000 === 0) o.onProgress?.(`Reading what was added to whom... ${n.toLocaleString('en-US')}`);
    const who = obj(a['recipient']);
    const id = str(who['id']);
    if (!id) continue;
    const dayKey = String(a['created'] ?? '').slice(0, 10);
    for (const r of arr(a['accountRequests']).map(obj)) {
      const adds = arr(r['attributeRequests']).map(obj).filter((x) => /^add$/i.test(String(x['op'] ?? '')));
      if (!adds.length) continue;
      const key = `${id}|${dayKey}`;
      const g = by.get(key) ?? { id, person: String(who['name'] ?? id), day: dayKey, added: 0, sources: new Set<string>(), by: new Set<string>(), examples: [] };
      g.added += adds.length;
      g.sources.add(str(obj(r['source'])['name']) ?? str(obj(r['provisioningTarget'])['name']) ?? '?');
      g.by.add(str(obj(a['requester'])['name']) ?? '?');
      for (const x of adds) if (g.examples.length < 4) g.examples.push(String(Array.isArray(x['value']) ? (x['value'] as unknown[])[0] : x['value'] ?? x['name'] ?? '').slice(0, 60));
      by.set(key, g);
    }
  }
  const hot = [...by.values()].filter((g) => g.added >= min).sort((a, b) => b.added - a.added).slice(0, 5000);
  const people = await peopleById(t, hot.map((h) => h.id), o.onProgress).catch(() => new Map());
  const rows = hot.map((g) => {
    const p = people.get(g.id);
    return { person: p?.name ?? g.person, personState: p ? (p.active ? p.lifecycle ?? 'active' : p.lifecycle ?? 'inactive') : '', day: g.day, added: g.added, sources: [...g.sources].join(', '), requestedBy: [...g.by].slice(0, 3).join(', '), examples: g.examples.join('; ') };
  });
  notes.push(`Identities who were given ${min} or more access items in one day. New joiners and role changes do this legitimately; look for identities who are neither, and for an identity as their own requester.`);
  return { days, min, rows, totals: { activities: n, people: new Set([...by.values()].map((g) => g.id)).size, flagged: rows.length }, notes };
}
