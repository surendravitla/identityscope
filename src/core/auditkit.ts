/**
 * Audit tools: a random sample an auditor can re-draw, a preview of what a certification
 * campaign would cover, and a go-live checklist. Read-only: search and list calls only.
 */
import { trailOf } from './governance-trail.js';
import { clusterHealth, workflowsOverview } from './tenant.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import type { Cell } from './types.js';
import { peopleById } from './warnings.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : (e as Error).message.split('\n')[0]!);

// ---------- Sample workbench ----------

export type Population = 'leavers' | 'joiners' | 'requests';
export const POPULATIONS: { id: Population; label: string; test: string }[] = [
  { id: 'leavers', label: 'Leavers: accounts disabled', test: 'Passes when the identity has no enabled account outside the source it comes from.' },
  { id: 'joiners', label: 'Joiners: account in place', test: 'Passes when the identity has at least one account besides the source it comes from.' },
  { id: 'requests', label: 'Access requests: approved by someone else', test: 'Passes when the request was approved by an identity other than the one who gets the access, or was rejected or cancelled.' },
];

/** A small repeatable random generator: the same seed always draws the same sample. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Picks `size` items. The list is put in a fixed order first, so the draw does not depend on the order ISC answered in. */
export function drawSample<T>(items: T[], size: number, seed: number, keyOf: (x: T) => string): T[] {
  const sorted = [...items].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  const rnd = seeded(seed);
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [sorted[i], sorted[j]] = [sorted[j]!, sorted[i]!];
  }
  return sorted.slice(0, Math.max(0, size));
}

export interface SampleRow {
  id: string;
  subject: string;
  date: string;
  measured: string;
  pass: boolean;
  why: string;
}

export interface SampleResult {
  population: Population;
  label: string;
  test: string;
  days: number;
  seed: number;
  populationSize: number;
  rows: SampleRow[];
  passed: number;
  notes: string[];
}

export async function auditSample(t: Transport, o: { population: Population; days: number; size: number; seed: number; now?: Date; onProgress?: (m: string) => void }): Promise<SampleResult> {
  const now = o.now ?? new Date();
  const since = ymd(now.getTime() - o.days * DAY);
  const spec = POPULATIONS.find((p) => p.id === o.population);
  if (!spec) throw new Error('Unknown kind of sample.');
  const notes: string[] = [];
  let all: SampleRow[] = [];
  if (o.population === 'requests') {
    o.onProgress?.('Reading access requests...');
    let n = 0;
    for await (const r of pageList(t, '/access-request-status/v1', {}, { max: 50_000 })) {
      const created = String(r['created'] ?? '');
      if (created.slice(0, 10) < since) continue;
      if (++n % 2000 === 0) o.onProgress?.(`Reading access requests... ${n.toLocaleString('en-US')}`);
      const tr = trailOf(r);
      const approvers = tr.steps.filter((s) => /approv/i.test(s.decision) && !/pending|waiting/i.test(s.decision)).map((s) => s.approver ?? '?');
      const other = approvers.some((a) => a !== tr.requestedFor);
      const closedWithout = tr.outcome === 'rejected' || tr.outcome === 'cancelled';
      const pass = closedWithout || (tr.outcome === 'completed' && other);
      const why = closedWithout ? `Request was ${tr.outcome}` : tr.outcome === 'open' ? 'Still open' : tr.outcome === 'failed' ? 'Provisioning failed' : !approvers.length ? 'Completed without a recorded approval' : other ? `Approved by ${approvers.filter((a) => a !== tr.requestedFor).join(', ')}` : 'Approved only by the identity who gets the access';
      all.push({ id: tr.id, subject: `${tr.requestedFor ?? '?'}: ${tr.access}`, date: tr.submitted.slice(0, 10), measured: tr.steps.length ? `${tr.steps.length} approval step${tr.steps.length === 1 ? '' : 's'}` : 'no approval step', pass, why });
    }
    if (!all.length) notes.push('ISC returned no access requests for the period. A sign-in that is not an org admin sees only its own requests.');
  } else {
    o.onProgress?.('Reading sources...');
    const authoritative = new Set<string>();
    for await (const s of pageList(t, '/sources/v1', {})) if (s['authoritative'] === true) authoritative.add(String(s['id']));
    const query = o.population === 'leavers' ? `inactive:true AND modified:>=${since}` : `created:>=${since}`;
    o.onProgress?.('Reading identities...');
    let n = 0;
    for await (const d of pageSearch(t, ['identities'], query, { includeNested: true, fields: ['id', 'name', 'displayName', 'created', 'modified', 'inactive', 'attributes', 'accounts'], max: 200_000 })) {
      if (++n % 2000 === 0) o.onProgress?.(`Reading identities... ${n.toLocaleString('en-US')}`);
      const date = String((o.population === 'leavers' ? d['modified'] : d['created']) ?? '').slice(0, 10);
      if (date < since) continue;
      if (o.population === 'leavers' && d['inactive'] !== true) continue;
      const others = arr(d['accounts']).map(obj).filter((a) => !authoritative.has(String(obj(a['source'])['id'])));
      const enabled = others.filter((a) => a['disabled'] !== true);
      const name = str(d['displayName']) ?? str(d['name']) ?? String(d['id']);
      if (o.population === 'leavers') {
        all.push({ id: String(d['id']), subject: name, date, measured: `${enabled.length} enabled of ${others.length} accounts`, pass: enabled.length === 0, why: enabled.length ? `Still enabled: ${enabled.slice(0, 4).map((a) => `${str(a['name']) ?? '?'} on ${str(obj(a['source'])['name']) ?? '?'}`).join(', ')}${enabled.length > 4 ? '...' : ''}` : 'No enabled account outside the authoritative source' });
      } else {
        all.push({ id: String(d['id']), subject: name, date, measured: `${others.length} account${others.length === 1 ? '' : 's'} besides the authoritative source`, pass: others.length > 0, why: others.length ? `Has ${others.slice(0, 4).map((a) => str(obj(a['source'])['name']) ?? '?').join(', ')}` : 'Only the authoritative source so far' });
      }
    }
    if (o.population === 'leavers') notes.push('The date is when ISC last changed the identity, which for a leaver is normally the day it became inactive.');
  }
  const rows = drawSample(all, o.size, o.seed, (x) => x.id);
  const populationSize = all.length;
  all = [];
  notes.push(`Sample number ${o.seed}: drawing again with the same number, period and data gives the same ${rows.length} items.`);
  return { population: o.population, label: spec.label, test: spec.test, days: o.days, seed: o.seed, populationSize, rows, passed: rows.filter((r) => r.pass).length, notes };
}

export const sampleTable = (s: SampleResult): { columns: string[]; rows: Cell[][] } => ({
  columns: ['Item', 'Date', 'Measured', 'Result', 'Why'],
  rows: s.rows.map((r) => [r.subject, r.date, r.measured, r.pass ? 'Passed' : 'Explain', r.why]),
});

// ---------- Campaign preview ----------

export interface CampaignPreview {
  scope: string;
  identities: number;
  items: number;
  reviewers: { name: string; status: string; identities: number; items: number }[];
  noManager: number;
  reviewersWhoLeft: number;
  inactiveIdentities: number;
  heaviest: number;
  notes: string[];
}

/** An estimate of a manager certification: who would be reviewed, by whom, and how much each reviewer gets. */
export async function campaignPreview(t: Transport, o: { sourceId?: string; sourceName?: string; query?: string; onProgress?: (m: string) => void }): Promise<CampaignPreview> {
  if (o.sourceId && !/^[A-Za-z0-9-]{1,64}$/.test(o.sourceId)) throw new Error('Pick a source.');
  const parts = [o.query?.trim() ? `(${o.query.trim()})` : '', o.sourceId ? `@accounts(source.id:${JSON.stringify(o.sourceId)})` : ''].filter(Boolean);
  const query = parts.length ? parts.join(' AND ') : '*';
  const by = new Map<string, { identities: number; items: number }>();
  let identities = 0;
  let items = 0;
  let noManager = 0;
  let inactive = 0;
  o.onProgress?.('Reading the identities in scope...');
  for await (const d of pageSearch(t, ['identities'], query, { includeNested: false, fields: ['id', 'inactive', 'manager', 'accessCount', 'entitlementCount', 'roleCount', 'accessProfileCount'], max: 500_000 })) {
    identities++;
    if (identities % 5000 === 0) o.onProgress?.(`Reading the identities in scope... ${identities.toLocaleString('en-US')}`);
    if (d['inactive'] === true) inactive++;
    const n = Number(d['accessCount'] ?? Number(d['entitlementCount'] ?? 0) + Number(d['roleCount'] ?? 0) + Number(d['accessProfileCount'] ?? 0)) || 0;
    items += n;
    const m = str(obj(d['manager'])['id']);
    if (!m) {
      noManager++;
      continue;
    }
    const g = by.get(m) ?? { identities: 0, items: 0 };
    g.identities++;
    g.items += n;
    by.set(m, g);
  }
  o.onProgress?.('Checking the reviewers...');
  const people = await peopleById(t, [...by.keys()]);
  const reviewers = [...by.entries()].map(([id, g]) => ({ name: people.get(id)?.name ?? id, status: people.get(id)?.status ?? 'no longer in ISC', ...g })).sort((a, b) => b.items - a.items);
  const notes = [
    'This is an estimate for a campaign where each manager reviews their direct reports. ISC builds the real campaign, so its numbers can differ.',
    'Access items are counted from what search holds for each identity (roles, access profiles and entitlements).',
  ];
  if (o.sourceId) notes.push('Scope is every identity with an account on the source. All access of those identities is counted, not only access on that source.');
  return { scope: [o.sourceName ? `Identities with an account on ${o.sourceName}` : '', o.query?.trim() ? `matching ${o.query.trim()}` : ''].filter(Boolean).join(', ') || 'Every identity', identities, items, reviewers: reviewers.slice(0, 2000), noManager, reviewersWhoLeft: reviewers.filter((r) => r.status !== 'active').length, inactiveIdentities: inactive, heaviest: reviewers[0]?.items ?? 0, notes };
}

// ---------- Go-live checklist ----------

export interface ChecklistItem {
  id: string;
  area: string;
  label: string;
  /** null when it could not be read. */
  ok: boolean | null;
  count: number | null;
  detail: string;
  examples: string[];
  /** Page of the program that shows more. */
  page?: string;
}

export async function goLiveChecklist(t: Transport, o: { now?: Date; onProgress?: (m: string) => void } = {}): Promise<{ items: ChecklistItem[]; done: number; notes: string[] }> {
  const items: ChecklistItem[] = [];
  const step = async (id: string, area: string, label: string, page: string | undefined, work: () => Promise<{ bad: string[]; total?: number; okText: string; badText: (n: number) => string }>) => {
    o.onProgress?.(`${label}...`);
    try {
      const r = await work();
      items.push({ id, area, label, ok: r.bad.length === 0, count: r.bad.length, detail: r.bad.length ? r.badText(r.bad.length) : r.okText, examples: r.bad.slice(0, 25), page });
    } catch (e) {
      items.push({ id, area, label, ok: null, count: null, detail: `Could not be read (${reason(e)}).`, examples: [], page });
    }
  };
  const sources: Record<string, unknown>[] = [];
  await step('source-owner', 'Sources', 'Every source has an owner', 'lookup', async () => {
    for await (const s of pageList(t, '/sources/v1', {})) sources.push(s);
    return { bad: sources.filter((s) => !str(obj(s['owner'])['id'])).map((s) => String(s['name'])), okText: `All ${sources.length} sources have an owner`, badText: (n) => `${n} of ${sources.length} sources have no owner` };
  });
  await step('source-health', 'Sources', 'Every source connects', 'lookup', async () => ({
    bad: sources.filter((s) => s['healthy'] === false || /ERROR|FAIL/i.test(String(s['status'] ?? ''))).map((s) => String(s['name'])),
    okText: 'No source reports a connection problem',
    badText: (n) => `${n} sources report a connection problem`,
  }));
  await step('va', 'Virtual Appliances', 'Every Virtual Appliance cluster is in a normal state', 'tenant', async () => {
    const c = await clusterHealth(t);
    return { bad: c.filter((x) => !x.healthy).map((x) => `${x.name}: ${x.alert ?? x.status ?? 'needs attention'}`), okText: `All ${c.length} clusters are normal`, badText: (n) => `${n} of ${c.length} clusters need attention` };
  });
  const profiles: Record<string, unknown>[] = [];
  await step('profile-states', 'Lifecycle', 'Every identity profile has lifecycle states', 'warnings', async () => {
    const bad: string[] = [];
    for await (const p of pageList(t, '/identity-profiles/v1', {})) {
      profiles.push(p);
      const states: Record<string, unknown>[] = [];
      for await (const s of pageList(t, `/identity-profiles/v1/${String(p['id'])}/lifecycle-states`, {})) states.push(s);
      p['__states'] = states;
      if (!states.length) bad.push(String(p['name']));
    }
    return { bad, okText: `All ${profiles.length} identity profiles have lifecycle states`, badText: (n) => `${n} identity profiles have no lifecycle state` };
  });
  await step('leaver-state', 'Lifecycle', 'Every identity profile has a state that disables accounts for leavers', 'warnings', async () => ({
    bad: profiles
      .filter((p) => !arr(p['__states']).map(obj).some((s) => s['enabled'] !== false && arr(s['accountActions']).map(obj).some((a) => /DISABLE|DELETE/i.test(String(a['action'] ?? '')))))
      .map((p) => String(p['name'])),
    okText: 'Each profile has a switched-on state that disables or deletes accounts',
    badText: (n) => `${n} identity profiles have no switched-on state that disables or deletes accounts`,
  }));
  await step('workflows', 'Automation', 'No enabled workflow failed in the last 7 days', 'tenant', async () => {
    const w = await workflowsOverview(t, o.now ?? new Date(), 7);
    const names = [...new Set(w.failed.map((f) => f.workflow))];
    return { bad: names, okText: `${w.workflows.filter((x) => x.enabled).length} enabled workflows, none failed`, badText: (n) => `${n} workflow${n === 1 ? "" : "s"} had failed runs` };
  });
  for (const [index, id, label] of [['roles', 'role-owner', 'Every role has an owner'], ['accessprofiles', 'ap-owner', 'Every access profile has an owner']] as const) {
    await step(id, 'Access model', label, 'lookup', async () => {
      const bad: string[] = [];
      let total = 0;
      for await (const d of pageSearch(t, [index], '*', { includeNested: false, fields: ['id', 'name', 'owner'], max: 100_000 })) {
        total++;
        if (!str(obj(d['owner'])['id'])) bad.push(str(d['name']) ?? String(d['id']));
      }
      return { bad, okText: `All ${total} have an owner`, badText: (n) => `${n} of ${total} have no owner` };
    });
  }
  await step('processing', 'Identities', 'No identity has a processing error', 'reports', async () => {
    const bad: string[] = [];
    for await (const d of pageSearch(t, ['identities'], 'processingState:ERROR', { includeNested: false, fields: ['id', 'displayName', 'name'], max: 5000 })) bad.push(str(d['displayName']) ?? str(d['name']) ?? String(d['id']));
    return { bad, okText: 'ISC refreshed every identity cleanly', badText: (n) => `${n}${n >= 5000 ? ' or more' : ''} identities have a processing error` };
  });
  await step('sod', 'Controls', 'Separation-of-duties policies are defined', 'certs', async () => {
    let n = 0;
    for await (const _ of pageList(t, '/sod-policies/v1', {})) n++;
    return { bad: n ? [] : ['No policy is defined'], okText: `${n} policies are defined`, badText: () => 'No separation-of-duties policy is defined' };
  });
  for (const p of profiles) delete p['__states'];
  return { items, done: items.filter((i) => i.ok === true).length, notes: ['A tick means the tenant passes that check today. A red item is a prompt to look, not proof that something is wrong for your design.'] };
}
