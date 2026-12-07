/**
 * The instant check: a set of daily operations checks, each with a number,
 * limits that turn it amber or red, what is new since the previous check and,
 * where useful, the top causes. Read-only.
 */
import { credentialsOverview } from './credentials.js';
import { provisioningSpeed } from './audit-readiness.js';
import { eachPerson, joinerWork, leaverWork } from './lifecycle-gaps.js';
import { runReport } from './engine.js';
import { accessEnding, iscAdmins, levelLabel, peopleEnding, stuckOnLeavers, type PeopleEndingSettings } from './warnings.js';
import { clusterHealth, workflowsOverview } from './tenant.js';
import { DELIVERY_COLUMNS, deliveryCells, triggerDeliveries, type DeliveryDays } from './trigger-deliveries.js';
import { provisioningRetries, retryCells, RETRY_COLUMNS, workflowRetries } from './retries.js';
import { normalizeError } from './lab/workflow-health.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import type { Cell, ReportDefinition } from './types.js';

export type CheckStatus = 'ok' | 'warn' | 'bad' | 'error' | 'off';

export interface CheckSpec {
  id: string;
  label: string;
  description: string;
  /** What one unit of the number is, e.g. "errors". */
  unit: string;
  /** Built-in report behind the check (opened from the check, and used to measure it). */
  report?: string;
  /** Parameter of the report that holds the number of days, if any. */
  daysParam?: string;
  defaults: { warn: number; bad: number; days?: number };
  /** The number is a total that should not grow: limits apply to the increase since the previous check. */
  growth?: boolean;
  /** Columns that identify a row, for "new since the last check". Default: the first three. */
  keyColumns?: number[];
  /** Runs only when turned on in the settings (it needs setting up first). */
  optIn?: boolean;
}

/**
 * The checks of the All tenants overview unless the user picks others: whether each tenant is
 * running (provisioning, aggregation, appliances, workflows, processing, requests, credentials).
 * They are quick on a tenant of any size. The checks that read every identity or account stay on
 * each tenant's own Instant check.
 */
export const OVERVIEW_DEFAULT = ['provisioning-errors', 'aggregation-failures', 'stale-sources', 'va-clusters', 'workflow-failures', 'sources-in-error', 'identity-errors', 'stuck-requests', 'api-credentials'];

export const CHECKS: CheckSpec[] = [
  {
    id: 'provisioning-errors',
    label: 'Provisioning errors',
    description: 'Account changes ISC tried to make that ended with an error.',
    unit: 'errors',
    report: 'provisioning-errors',
    daysParam: 'days',
    defaults: { warn: 1, bad: 20, days: 1 },
    keyColumns: [0, 2, 3, 4],
  },
  {
    id: 'aggregation-failures',
    label: 'Failed aggregations',
    description: 'Account or entitlement aggregations that failed.',
    unit: 'failed aggregations',
    report: 'aggregation-failures',
    daysParam: 'days',
    defaults: { warn: 1, bad: 3, days: 1 },
    keyColumns: [0, 1],
  },
  {
    id: 'stale-sources',
    label: 'Sources not aggregated',
    description: 'Sources with no successful account aggregation in the period (file-based sources are skipped).',
    unit: 'sources',
    defaults: { warn: 1, bad: 5, days: 2 },
    keyColumns: [0],
  },
  {
    id: 'va-clusters',
    label: 'Virtual Appliances',
    description: 'VA clusters or appliances that are not in a normal state. When a VA is down, its sources cannot aggregate or provision.',
    unit: 'problems',
    defaults: { warn: 1, bad: 1 },
    keyColumns: [0, 1],
  },
  {
    id: 'workflow-failures',
    label: 'Failed workflow runs',
    description: 'Runs of enabled workflows that failed.',
    unit: 'failed runs',
    report: 'workflow-failures',
    daysParam: 'days',
    defaults: { warn: 1, bad: 10, days: 1 },
    keyColumns: [0, 1],
  },
  {
    id: 'sources-in-error',
    label: 'Sources in error or without owner',
    description: 'Sources whose connection check fails, or that have no owner.',
    unit: 'sources',
    report: 'sources-needing-attention',
    defaults: { warn: 1, bad: 10 },
    keyColumns: [0],
  },
  {
    id: 'identity-errors',
    label: 'Identities with processing errors',
    description: 'Identities ISC could not refresh cleanly.',
    unit: 'identities',
    report: 'identities-with-processing-errors',
    defaults: { warn: 1, bad: 50 },
    keyColumns: [0, 1],
  },
  {
    id: 'stuck-requests',
    label: 'Stuck access requests',
    description: 'Access requests still in progress after some days.',
    unit: 'requests',
    report: 'stuck-access-requests',
    daysParam: 'olderThanDays',
    defaults: { warn: 1, bad: 20, days: 3 },
  },
  {
    id: 'leavers-with-access',
    label: 'Leavers with enabled accounts',
    description: 'Identities who left but still have enabled accounts on non-authoritative sources.',
    unit: 'accounts',
    report: 'terminated-users-with-active-accounts',
    defaults: { warn: 1, bad: 10 },
  },
  {
    id: 'campaigns-at-risk',
    label: 'Campaigns at risk',
    description: 'Active certification campaigns due within the period and less than 80% complete.',
    unit: 'campaigns',
    report: 'campaign-progress',
    defaults: { warn: 1, bad: 3, days: 7 },
    keyColumns: [0],
  },
  {
    id: 'uncorrelated-growth',
    label: 'Uncorrelated accounts',
    description: 'Accounts not linked to anyone. Limits apply to the increase since the previous check.',
    unit: 'accounts',
    report: 'accounts-by-source',
    growth: true,
    defaults: { warn: 1, bad: 1000 },
  },
  {
    id: 'api-credentials',
    label: 'API credentials',
    description: 'Personal access tokens that expire soon, and tokens or API clients still active whose owner has left.',
    unit: 'credentials',
    defaults: { warn: 1, bad: 5, days: 30 },
    keyColumns: [0, 1],
  },
  {
    id: 'access-ending',
    label: 'Access ending soon',
    description: 'Access granted with an end date that ISC will remove within the next days. Renew it before then if it is still needed.',
    unit: 'items',
    defaults: { warn: 1, bad: 1000, days: 7 },
    keyColumns: [0, 1, 2],
  },
  {
    id: 'stuck-on-leavers',
    label: 'Waiting on identities who left',
    description: 'Open certification reviews and pending approvals assigned to someone who left. They will not move until reassigned.',
    unit: 'items',
    defaults: { warn: 1, bad: 10 },
    keyColumns: [0, 1, 2],
  },
  {
    id: 'admins-left',
    label: 'ISC admins who left',
    description: 'Identities who still hold a user level in ISC itself (such as Org admin) but have left.',
    unit: 'identities',
    defaults: { warn: 1, bad: 1 },
    keyColumns: [0, 1],
  },
  {
    id: 'past-end-date',
    label: 'Active after end date',
    description: 'Identities still active although their end date has passed. Set the end-date attribute on the Warnings page.',
    unit: 'identities',
    defaults: { warn: 1, bad: 20 },
    keyColumns: [0, 2],
    optIn: true,
  },
  {
    id: 'lifecycle-gaps',
    label: 'Joiner and leaver gaps',
    description: 'Active identities missing an account that nearly everyone in their identity profile has, and active identities whose HR account is disabled.',
    unit: 'identities',
    defaults: { warn: 1, bad: 25 },
    keyColumns: [0, 1],
  },
  {
    id: 'event-triggers',
    label: 'Event trigger deliveries',
    description: 'Event trigger subscriptions with failed deliveries in the last 48 hours. Each run also keeps the number of deliveries per day, because ISC forgets them after one or two days.',
    unit: 'subscriptions',
    defaults: { warn: 1, bad: 1 },
    keyColumns: [0],
    optIn: true,
  },
  {
    id: 'slow-removals',
    label: 'Slow access removals',
    description: 'Account disables and deletes in the last days that took longer than 24 hours, or are still not done after 24 hours.',
    unit: 'removals',
    defaults: { warn: 1, bad: 10, days: 7 },
    keyColumns: [0, 1, 3],
  },
];

export interface CheckSetting {
  enabled?: boolean;
  warn?: number;
  bad?: number;
  days?: number;
}

export interface CheckPrevious {
  value: number | null;
  keys?: string[];
}

export interface CheckResult {
  id: string;
  label: string;
  description: string;
  unit: string;
  status: CheckStatus;
  value: number | null;
  previous: number | null;
  /** Rows (or units) not present in the previous check. */
  newCount: number;
  newItems: string[];
  summary: string;
  limits: { warn: number; bad: number; days?: number; growth?: boolean };
  top: { label: string; count: number }[];
  columns: string[];
  rows: Cell[][];
  /** Every row the check found, for the download. `rows` is the first part of it, for the screen. */
  allRows?: Cell[][];
  allLaterRows?: Cell[][];
  keys: string[];
  /** Key of each shown row (same order as rows), to accept one as an exception. */
  rowKeys: string[];
  /** Rows left out because they were accepted as exceptions. */
  accepted: number;
  report?: string;
  params?: Record<string, unknown>;
  /** Failures that went through on a later try: counted, and listed apart from the rows above. */
  retry?: RetryInfo;
  /** Event trigger deliveries seen by this run, per subscription and day, for the kept counts. */
  deliveries?: DeliveryDays;
  error?: string;
  durationMs: number;
}

export interface RetryInfo {
  failed: number;
  later: number;
  part: number;
  still: number;
  laterRows: Cell[][];
}

export interface RunChecksOptions {
  transport: Transport;
  loadReport: (id: string) => ReportDefinition;
  settings?: Record<string, CheckSetting>;
  previous?: Record<string, CheckPrevious>;
  only?: string[];
  now?: Date;
  concurrency?: number;
  onProgress?: (message: string) => void;
  /** Called with each check's result as soon as that check is done, in the order they finish. */
  onResult?: (result: CheckResult) => void;
  /** Where the end date of people is kept, for "Active after end date". */
  people?: PeopleEndingSettings;
  /** Accepted exceptions still in force: check id → row keys to leave out. */
  accepted?: Record<string, string[]>;
}

interface Measured {
  value: number;
  columns: string[];
  rows: Cell[][];
  top?: { label: string; count: number }[];
  retry?: RetryInfo;
  /** Every failure that succeeded later; retry.laterRows holds the first 500 for the screen. */
  laterAll?: Cell[][];
  deliveries?: DeliveryDays;
}

const MAX_ROWS = 200;
const MAX_KEYS = 5000;

function topBy(rows: Cell[][], col: number, n = 3): { label: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = r[col] === null || r[col] === undefined || r[col] === '' ? '(none)' : String(r[col]);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([label, count]) => ({ label, count }));
}

/** The "top 3" again after accepted rows were left out: found by the column the check grouped on. */
function topAgain(_spec: CheckSpec, before: Measured, after: Measured): { label: string; count: number }[] {
  const top = before.top ?? [];
  if (!top.length) return [];
  const width = before.rows[0]?.length ?? 0;
  for (let c = 0; c < width; c++) {
    const t = topBy(before.rows, c, top.length);
    if (t.length === top.length && t.every((x, i) => x.label === top[i]!.label && x.count === top[i]!.count)) return topBy(after.rows, c, top.length);
  }
  return top;
}

async function measure(spec: CheckSpec, s: CheckSetting, o: RunChecksOptions, note: (text: string) => void = () => undefined): Promise<Measured> {
  const t = o.transport;
  const now = o.now ?? new Date();
  const days = s.days;
  const run = async (id: string, params: Record<string, unknown> = {}) => {
    const r = await runReport(o.loadReport(id), { transport: t, params, now });
    return { columns: r.columns.map((c) => c.label), rows: r.rows };
  };
  switch (spec.id) {
    case 'provisioning-errors': {
      const p = await provisioningRetries(t, { now, days });
      const open = p.rows.filter((r) => r.result !== 'Succeeded later');
      const causes = new Map<string, number>();
      for (const r of open) {
        const k = `${normalizeError(r.error) || 'No error text'} (${r.source})`;
        causes.set(k, (causes.get(k) ?? 0) + 1);
      }
      const top = [...causes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([label, count]) => ({ label, count }));
      return { value: open.length, columns: RETRY_COLUMNS, rows: open.map(retryCells), top, retry: { ...p.totals, laterRows: p.rows.filter((r) => r.result === 'Succeeded later').slice(0, 500).map(retryCells) }, laterAll: p.rows.filter((r) => r.result === 'Succeeded later').map(retryCells) };
    }
    case 'aggregation-failures': {
      const r = await run('aggregation-failures', { days });
      return { value: r.rows.length, ...r, top: topBy(r.rows, 1) };
    }
    case 'stale-sources': {
      const since = new Date(now.getTime() - (days ?? 2) * 86_400_000).toISOString().slice(0, 10);
      const ok = new Set<string>();
      for await (const e of pageSearch(t, ['events'], `operation:AGGREGATE AND status:PASSED AND created:>=${since}`, { includeNested: false, fields: ['technicalName', 'status', 'attributes', 'created'] })) {
        const tn = String(e['technicalName'] ?? '');
        const name = (e['attributes'] as { sourceName?: string } | undefined)?.sourceName;
        const created = Date.parse(String(e['created'] ?? ''));
        if (name && e['status'] === 'PASSED' && tn.includes('ACCOUNT_AGGREGATE') && !(created < Date.parse(since))) ok.add(name.toLowerCase());
      }
      const rows: Cell[][] = [];
      for await (const src of pageList(t, '/sources/v1', {})) {
        const kind = `${src['type'] ?? ''} ${src['connector'] ?? ''} ${src['connectorName'] ?? ''}`;
        if (/delimited|flat ?file/i.test(kind)) continue;
        const name = String(src['name'] ?? src['id']);
        if (!ok.has(name.toLowerCase())) rows.push([name, (src['type'] as string) ?? null, (src['owner'] as { name?: string } | null)?.name ?? null, (src['status'] as string) ?? null]);
      }
      rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      return { value: rows.length, columns: ['Source', 'Type', 'Owner', 'Status'], rows };
    }
    case 'va-clusters': {
      const rows: Cell[][] = [];
      for (const c of await clusterHealth(t)) {
        if (c.status && c.status !== 'NORMAL') rows.push([c.name, 'Cluster', c.status, c.alert ?? null, null]);
        else if (c.operational === false) rows.push([c.name, 'Cluster', 'not operational', c.alert ?? null, null]);
        for (const v of c.clients) if (!v.healthy) rows.push([c.name, v.name, v.status ?? '?', v.sinceLastSeen ? `last seen ${v.sinceLastSeen} ago` : v.lastSeen ?? null, v.version ?? null]);
      }
      return { value: rows.length, columns: ['Cluster', 'Appliance', 'Status', 'Details', 'Version'], rows, top: topBy(rows, 0) };
    }
    case 'workflow-failures': {
      const w = await workflowsOverview(t, now, days ?? 1);
      const r = await workflowRetries(t, w.failed, w.runs);
      const cells = (x: (typeof r.rows)[number]): Cell[] => [x.workflow, x.started ? `${x.started.replace('T', ' ').slice(0, 19)}Z` : null, x.subject || null, x.step || null, x.result, x.later || null, x.id];
      const open = r.rows.filter((x) => x.result !== 'Succeeded later');
      const rows = open.map(cells);
      return { value: rows.length, columns: ['Workflow', 'Started', 'For', 'Failed step', 'Result', 'Later run', 'Run ID'], rows, top: topBy(rows, 0), retry: { failed: r.totals.failed, later: r.totals.later, part: 0, still: rows.length, laterRows: r.rows.filter((x) => x.result === 'Succeeded later').map(cells) } };
    }
    case 'event-triggers': {
      const d = await triggerDeliveries(t, { now });
      const failing = d.rows.filter((r) => r.enabled && (r.failed ?? 0) > 0);
      const rows = deliveryCells({ ...d, rows: failing });
      return { value: rows.length, columns: DELIVERY_COLUMNS, rows, deliveries: d.days };
    }
    case 'sources-in-error': {
      const r = await run('sources-needing-attention');
      return { value: r.rows.length, ...r };
    }
    case 'identity-errors': {
      const r = await run('identities-with-processing-errors');
      return { value: r.rows.length, ...r, top: topBy(r.rows, 4) };
    }
    case 'stuck-requests': {
      const r = await run('stuck-access-requests', { olderThanDays: days });
      return { value: r.rows.length, ...r };
    }
    case 'leavers-with-access': {
      const r = await run('terminated-users-with-active-accounts');
      const src = r.columns.findIndex((c) => /source/i.test(c));
      return { value: r.rows.length, ...r, top: src >= 0 ? topBy(r.rows, src) : undefined };
    }
    case 'campaigns-at-risk': {
      const rows: Cell[][] = [];
      const limit = now.getTime() + (days ?? 7) * 86_400_000;
      for await (const c of pageList(t, '/campaigns/v1', { detail: 'FULL' })) {
        if (c['status'] !== 'ACTIVE') continue;
        const deadline = Date.parse(String(c['deadline'] ?? ''));
        const total = Number(c['totalCertifications'] ?? 0);
        const done = Number(c['completedCertifications'] ?? 0);
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        if (Number.isFinite(deadline) && deadline <= limit && pct < 80) rows.push([String(c['name']), String(c['deadline']).slice(0, 10), `${pct}%`, total - done]);
      }
      rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      return { value: rows.length, columns: ['Campaign', 'Due', 'Complete', 'Reviews open'], rows };
    }
    case 'access-ending': {
      const a = await accessEnding(t, { now, days: days ?? 7 });
      const rows: Cell[][] = a.rows.map((x) => [x.person, x.access, x.removeDate.slice(0, 10), x.type, x.manager ?? null, x.daysLeft]);
      return { value: rows.length, columns: ['Identity', 'Access', 'Ends', 'Type', 'Manager', 'Days left'], rows, top: topBy(rows, 4) };
    }
    case 'stuck-on-leavers': {
      const s = await stuckOnLeavers(t, { now });
      const rows: Cell[][] = s.rows.map((x) => [x.kind, x.item, x.waitingOn, x.status, x.detail]);
      return { value: rows.length, columns: ['What', 'Item', 'Waiting on', 'Status', 'When'], rows, top: topBy(rows, 0) };
    }
    case 'admins-left': {
      const a = await iscAdmins(t);
      const rows: Cell[][] = a.rows.filter((x) => x.status !== 'active').map((x) => [x.person, x.levels.map(levelLabel).join(', '), x.status, x.lifecycle ?? null]);
      return { value: rows.length, columns: ['Identity', 'User levels', 'Status', 'Lifecycle state'], rows, top: topBy(rows, 1) };
    }
    case 'past-end-date': {
      const p = await peopleEnding(t, { ...(o.people ?? {}), now, days: 0 });
      if (p.checked && !p.withDate) throw new Error(`no active identity has a date in "${p.attribute}"; set the end-date attribute on the Warnings page`);
      const rows: Cell[][] = p.pastEnd.map((x) => [x.person, x.endDate.slice(0, 10), x.manager ?? null, x.lifecycle ?? null, -x.daysLeft]);
      return { value: rows.length, columns: ['Identity', 'End date', 'Manager', 'Lifecycle state', 'Days past'], rows, top: topBy(rows, 2) };
    }
    case 'lifecycle-gaps': {
      // Accounts only: this check never looks at access.
      // Two passes over ISC, keeping nobody in memory: count first, then compare.
      const jw = joinerWork({ now });
      const lw = leaverWork();
      let read = 0;
      for await (const p of eachPerson(t, { access: false, attributes: [] })) {
        jw.count(p);
        if (++read % 1000 === 0) note(`reading every identity, pass 1 of 2: ${read.toLocaleString('en-US')}`);
      }
      read = 0;
      for await (const p of eachPerson(t, { access: false, attributes: [] })) {
        jw.check(p);
        lw.add(p);
        if (++read % 1000 === 0) note(`reading every identity, pass 2 of 2: ${read.toLocaleString('en-US')}`);
      }
      const j = jw.done();
      const l = lw.done();
      const rows: Cell[][] = [
        ...j.rows.map((x) => [x.person, 'Missed joiner', x.missing.length ? `no account on ${x.missing.join(', ')}` : x.reason, x.profile] as Cell[]),
        ...l.rows.filter((x) => x.kind === 'HR account disabled, identity active').map((x) => [x.person, 'HR says gone', x.detail, x.lifecycle ?? null] as Cell[]),
      ];
      return { value: rows.length, columns: ['Identity', 'Gap', 'Detail', 'Profile / state'], rows, top: topBy(rows, 1) };
    }
    case 'slow-removals': {
      const p = await provisioningSpeed(t, { now, days: days ?? 7 });
      const rows: Cell[][] = p.slow.map((x) => [x.person, x.source, x.op, x.started.slice(0, 16).replace('T', ' '), x.state, x.hours]);
      return { value: rows.length, columns: ['Identity', 'Source', 'Change', 'Started', 'State', 'Hours'], rows, top: topBy(rows, 1) };
    }
    case 'api-credentials': {
      const c = await credentialsOverview(t, { now, expiringDays: days ?? 30 });
      if (c.notes.some((n) => /^Personal access tokens: no permission/.test(n))) throw Object.assign(new Error('no permission to read personal access tokens'), { status: 403 });
      const rows: Cell[][] = c.credentials
        .filter((x) => x.flags.some((f) => /^Expires|^Owner/.test(f)))
        .map((x) => [x.kind, x.name, x.owner ?? null, x.flags.filter((f) => /^Expires|^Owner/.test(f)).join(', '), x.expires ? x.expires.slice(0, 10) : null, x.lastUsed ? x.lastUsed.slice(0, 10) : null]);
      return { value: rows.length, columns: ['Type', 'Name', 'Owner', 'Why', 'Expires', 'Last used'], rows, top: topBy(rows, 3) };
    }
    case 'uncorrelated-growth': {
      // Ask ISC for the counts (documented: filter "uncorrelated eq true" with count=true) instead of
      // reading every account, which takes many minutes on a tenant with hundreds of thousands.
      const countOf = async (filters: string): Promise<number | null> => {
        const res = await t.request({ method: 'GET', path: '/accounts/v1', query: { filters, limit: 1, offset: 0, count: true } });
        const n = Number(res.headers['x-total-count']);
        return res.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null;
      };
      const all = await countOf('uncorrelated eq true').catch(() => null);
      if (all !== null) {
        const rows: Cell[][] = [];
        if (all > 0) {
          for await (const s of pageList(t, '/sources/v1', {})) {
            const n = await countOf(`sourceId eq ${JSON.stringify(String(s['id']))} and uncorrelated eq true`).catch(() => null);
            if (n) rows.push([String(s['name'] ?? s['id']), n]);
          }
          rows.sort((a, b) => Number(b[1]) - Number(a[1]));
        }
        return { value: all, columns: ['Source', 'Uncorrelated accounts'], rows, top: rows.slice(0, 3).map((x) => ({ label: String(x[0]), count: Number(x[1]) })) };
      }
      const r = await runReport(o.loadReport('accounts-by-source'), { transport: t, now });
      const cols = r.columns.map((c) => c.label);
      const u = cols.findIndex((c) => /uncorrelated/i.test(c));
      const rows = r.rows.filter((x) => Number(x[u]) > 0).sort((a, b) => Number(b[u]) - Number(a[u]));
      const total = rows.reduce((n, x) => n + Number(x[u] ?? 0), 0);
      return { value: total, columns: cols, rows, top: rows.slice(0, 3).map((x) => ({ label: String(x[0]), count: Number(x[u]) })) };
    }
  }
  throw new Error(`Unknown check ${spec.id}`);
}

function statusFor(n: number, warn: number, bad: number): CheckStatus {
  if (n >= bad) return 'bad';
  if (n >= warn) return 'warn';
  return 'ok';
}

const fmt = (n: number) => n.toLocaleString('en-US');
/** "1 source", "2 sources", "1 identity", "1 failed aggregation". */
export const units = (n: number, unit: string) => (n === 1 ? (unit === 'people' ? 'person' : unit.replace(/ies$/, 'y').replace(/s$/, '')) : unit);

/** Runs the checks (a few at a time). A check that fails is reported as such; the others still run. */
export async function runChecks(o: RunChecksOptions): Promise<CheckResult[]> {
  const specs = CHECKS.filter((c) => (!o.only || o.only.includes(c.id)) && (c.optIn ? o.settings?.[c.id]?.enabled === true : o.settings?.[c.id]?.enabled !== false));
  const out: CheckResult[] = new Array(specs.length);
  let next = 0;
  let done = 0;
  // The progress line names the checks that are still running, not the one that just finished:
  // on a large tenant one check can run long after the others are done.
  const running = new Map<string, string>();
  const detail = new Map<string, string>();
  const say = () => {
    const names = [...running].map(([id, label]) => (detail.get(id) ? `${label} (${detail.get(id)})` : label));
    o.onProgress?.(`Checked ${done} of ${specs.length}${names.length ? `. Still running: ${names.join(', ')}` : ''}`);
  };
  const note = (id: string, text: string) => {
    detail.set(id, text);
    say();
  };
  const worker = async () => {
    while (next < specs.length) {
      const i = next++;
      const spec = specs[i]!;
      const s = { ...spec.defaults, ...(o.settings?.[spec.id] ?? {}) } as Required<Pick<CheckSetting, 'warn' | 'bad'>> & CheckSetting & { days: number | undefined };
      const prev = o.previous?.[spec.id];
      const started = Date.now();
      running.set(spec.id, spec.label);
      say();
      const params: Record<string, unknown> = {};
      if (spec.daysParam && s.days !== undefined) params[spec.daysParam] = s.days;
      const base = {
        id: spec.id,
        label: spec.label,
        description: spec.description,
        unit: spec.unit,
        limits: { warn: s.warn, bad: s.bad, days: s.days, growth: spec.growth },
        report: spec.report,
        params,
        previous: prev?.value ?? null,
      };
      try {
        const measured = await measure(spec, s, o, (text) => note(spec.id, text));
        const keyCols = spec.keyColumns ?? [0, 1, 2];
        const keyOf = (r: Cell[]) => keyCols.map((k) => (r[k] === null || r[k] === undefined ? '' : String(r[k]))).join(' | ');
        // Accepted exceptions: those rows are left out, and the count goes down with them
        // when the count is the number of rows (not for growth checks).
        const skip = new Set(o.accepted?.[spec.id] ?? []);
        const kept = skip.size ? measured.rows.filter((r) => !skip.has(keyOf(r))) : measured.rows;
        const accepted = measured.rows.length - kept.length;
        const m = { ...measured, rows: kept, value: accepted && !spec.growth && measured.value === measured.rows.length ? kept.length : measured.value };
        const keys = m.rows.slice(0, MAX_KEYS).map(keyOf);
        const seen = new Set(prev?.keys ?? []);
        const fresh = prev?.keys ? keys.filter((k) => !seen.has(k)) : [];
        let status: CheckStatus;
        let summary: string;
        let newCount: number;
        if (spec.growth) {
          const delta = prev?.value === null || prev?.value === undefined ? 0 : m.value - prev.value;
          status = statusFor(delta, s.warn, s.bad);
          newCount = Math.max(0, delta);
          summary = prev?.value === null || prev?.value === undefined
            ? `${fmt(m.value)} ${units(m.value, spec.unit)}; first measurement, the next check shows the change`
            : `${fmt(m.value)} ${units(m.value, spec.unit)}, ${delta === 0 ? 'no change' : `${delta > 0 ? '+' : '−'}${fmt(Math.abs(delta))}`} since the previous check`;
        } else {
          status = statusFor(m.value, s.warn, s.bad);
          newCount = fresh.length;
          summary = `${fmt(m.value)} ${units(m.value, spec.unit)}${spec.daysParam && s.days !== undefined ? ` (${spec.id === 'stuck-requests' ? `older than ${s.days} days` : `last ${s.days} day${s.days === 1 ? '' : 's'}`})` : spec.id === 'workflow-failures' ? ` (last ${s.days} day${s.days === 1 ? '' : 's'})` : spec.id === 'stale-sources' || spec.id === 'campaigns-at-risk' ? ` (${s.days} days)` : ''}${prev?.keys && fresh.length ? `, ${fmt(fresh.length)} new since the previous check` : ''}`;
        }
        if (m.retry?.later) summary += ` (${fmt(m.retry.later)} more succeeded on a later try)`;
        if (accepted) summary += ` (${fmt(accepted)} accepted as exception${accepted === 1 ? '' : 's'})`;
        const shown = m.rows.slice(0, MAX_ROWS);
        out[i] = { ...base, status, value: m.value, newCount, newItems: fresh.slice(0, 10), summary, top: accepted ? topAgain(spec, measured, m) : m.top ?? [], columns: m.columns, rows: shown, allRows: m.rows, allLaterRows: m.laterAll, retry: m.retry, deliveries: m.deliveries, keys, rowKeys: shown.map(keyOf), accepted, durationMs: Date.now() - started };
      } catch (e) {
        const err = e as Error & { status?: number };
        const msg = err.status === 403 ? 'No permission for this check with the current sign-in or token.' : err.message;
        out[i] = { ...base, status: 'error', value: null, newCount: 0, newItems: [], summary: msg, error: msg, top: [], columns: [], rows: [], keys: prev?.keys ?? [], rowKeys: [], accepted: 0, durationMs: Date.now() - started };
      }
      done++;
      running.delete(spec.id);
      detail.delete(spec.id);
      o.onResult?.(out[i]!);
      say();
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.concurrency ?? 3, specs.length) }, worker));
  return out;
}

const RANK: Record<CheckStatus, number> = { off: 0, ok: 0, error: 1, warn: 2, bad: 3 };
export function worstStatus(results: CheckResult[]): CheckStatus {
  return results.reduce<CheckStatus>((w, r) => (RANK[r.status] > RANK[w] ? r.status : w), 'ok');
}

/** True when a check got worse than in the previous run, or found new rows while not OK. */
export function gotWorse(r: CheckResult, previousStatus?: CheckStatus): boolean {
  if (r.status === 'ok' || r.status === 'off') return false;
  if (previousStatus === undefined) return true;
  return RANK[r.status] > RANK[previousStatus] || r.newCount > 0;
}

const STATUS_TEXT: Record<CheckStatus, string> = { ok: 'OK', warn: 'Attention', bad: 'Problem', error: 'Could not check', off: 'Off' };
export const statusText = (s: CheckStatus) => STATUS_TEXT[s];

/** The check results as a table, for files, emails and downloads. */
export function checksTable(results: CheckResult[], started: number, tenant?: string) {
  const rows: Cell[][] = results.map((r) => [
    r.label,
    STATUS_TEXT[r.status],
    r.value,
    r.limits.growth ? (r.previous === null ? null : (r.value ?? 0) - r.previous) : r.newCount,
    r.summary,
    r.top.map((x) => `${x.label}: ${x.count}`).join('; ') || null,
  ]);
  const cols = ['Check', 'Status', 'Number', 'New or change since previous check', 'Details', 'Top causes'];
  return {
    definition: { id: 'instant-check', name: 'Instant check', from: { dataset: 'sources' as const }, columns: cols.map((c) => ({ field: c, label: c })) },
    params: {},
    columns: cols.map((c) => ({ field: c, label: c, format: 'text' as const })),
    rows,
    generatedAt: new Date().toISOString(),
    tenant,
    stats: { fetched: {}, rows: rows.length, truncated: false, durationMs: Date.now() - started },
    warnings: [] as string[],
  };
}

/** One line per check that needs attention (counts and causes only, no names). */
export function checkLines(results: CheckResult[]): string[] {
  const lines = results
    .filter((r) => r.status !== 'ok' && r.status !== 'off')
    .sort((a, b) => RANK[b.status] - RANK[a.status])
    .map((r) => `${STATUS_TEXT[r.status].toUpperCase()} – ${r.label}: ${r.summary}${r.top.length ? `. Top: ${r.top.map((x) => `${x.label} (${x.count})`).join(', ')}` : ''}`);
  const ok = results.filter((r) => r.status === 'ok').length;
  lines.push(lines.length ? `${ok} other check${ok === 1 ? '' : 's'} OK.` : `All ${ok} checks OK.`);
  return lines;
}

export function checksHeadline(results: CheckResult[]): string {
  const bad = results.filter((r) => r.status === 'bad').length;
  const warn = results.filter((r) => r.status === 'warn').length;
  const err = results.filter((r) => r.status === 'error').length;
  const parts = [bad && `${bad} problem${bad === 1 ? '' : 's'}`, warn && `${warn} to look at`, err && `${err} could not run`].filter(Boolean);
  return parts.length ? parts.join(', ') : 'all OK';
}
