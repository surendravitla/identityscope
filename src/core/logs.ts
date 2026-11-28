/**
 * Logs.
 *
 * 1. A reader for the Virtual Appliance connector log (ccg.log). ISC has no API that returns this
 *    file, so it is read from a copy the user supplies. It is read line by line and only counts,
 *    groups and a limited number of example lines are kept, so the size of the file does not
 *    matter. Nothing is stored.
 * 2. What ISC itself recorded about sources: aggregation and source events, provisioning that
 *    ended with an error, and the state of the Virtual Appliances right now.
 */
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ------------------------------------------------------------ ccg.log

export type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';
const RANK: Record<string, number> = { FATAL: 5, ERROR: 4, WARN: 3, WARNING: 3, INFO: 2, DEBUG: 1, TRACE: 0 };

export interface CcgFilter {
  /** Part of the source (application) name. */
  source?: string;
  /** The least severe level to keep. */
  level?: LogLevel;
  from?: string;
  to?: string;
  /** Part of the message or the error. */
  text?: string;
  operation?: string;
}

export interface CcgGroup {
  level: string;
  source: string;
  operation: string;
  logger: string;
  /** The message with IDs, numbers and names replaced, so repeats fall together. */
  pattern: string;
  count: number;
  first: string;
  last: string;
  example: string;
  exception?: string;
}

export interface CcgLine {
  time: string;
  level: string;
  source: string;
  operation: string;
  message: string;
  exception?: string;
}

export interface CcgResult {
  totals: { lines: number; read: number; unreadable: number; matched: number; errors: number; warnings: number; first?: string; last?: string; groups: number; groupsLeftOut: number };
  bySource: { source: string; type: string; lines: number; errors: number; warnings: number; lastError?: string; lastErrorAt?: string }[];
  operations: { operation: string; lines: number; errors: number }[];
  byHour: { hour: string; lines: number; errors: number; warnings: number }[];
  groups: CcgGroup[];
  latest: CcgLine[];
  notes: string[];
}

/** Passwords, tokens and keys that sometimes end up in a log line are hidden before anything is kept. */
export function hideSecrets(s: string): string {
  return s
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 (hidden)')
    .replace(/((?:pass(?:word|wd)?|secret|token|authorization|api[_-]?key|private[_-]?key|credential)[A-Za-z_]*["']?\s*[=:]\s*["']?)([^\s"',;&}]+)/gi, '$1(hidden)');
}

/** Replaces what differs between otherwise equal messages. */
export function logPattern(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b[0-9a-f]{24,}\b/gi, '<id>')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, '<email>')
    .replace(/\b(?:CN|OU|UID)=[^,"']+(?:,\s*(?:CN|OU|DC|O|UID)=[^,"'\]\)]+)*/gi, '<dn>')
    .replace(/"[^"]{1,200}"/g, '"<text>"')
    .replace(/'[^']{1,200}'/g, "'<text>'")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?\b/g, '<time>')
    .replace(/\b\d+(?:[.,]\d+)*\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v !== '') return v;
    if (typeof v === 'number') return String(v);
  }
  return undefined;
};

/** One line of ccg.log as the fields this reader uses, or undefined when the line is not JSON. */
export function parseCcgLine(line: string): CcgLine | undefined {
  const s = line.trim();
  if (!s.startsWith('{')) return undefined;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(s) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object') return undefined;
  const message = pick(o, ['message', 'msg']) ?? '';
  const exception = pick(o, ['exception', 'stack_trace', 'stacktrace', 'stackTrace']);
  const time = pick(o, ['@timestamp', 'timestamp', 'time']) ?? '';
  return {
    time,
    level: (pick(o, ['level', 'severity']) ?? '').toUpperCase(),
    // "Active Directory [source]" is how the appliance names a source.
    source: (pick(o, ['Application', 'application', 'source_name', 'sourceName']) ?? '').replace(/\s*\[source[^\]]*\]\s*$/i, ''),
    operation: pick(o, ['Operation', 'operation', 'messageType']) ?? '',
    message: hideSecrets(message),
    exception: exception ? hideSecrets(exception) : undefined,
    // Kept for grouping only.
    ...({ type: pick(o, ['AppType', 'appType']) ?? '', logger: pick(o, ['logger_name', 'logger', 'class']) ?? '' } as object),
  };
}

const MAX_GROUPS = 3000;
const MAX_LATEST = 500;

/** Feed it lines; ask for the result at the end. Memory stays small whatever the size of the log. */
export function ccgReader(filter: CcgFilter = {}): { add(line: string): void; done(): CcgResult } {
  const min = filter.level ? RANK[filter.level] ?? 0 : 0;
  const wantSource = filter.source?.trim().toLowerCase();
  const wantText = filter.text?.trim().toLowerCase();
  const wantOp = filter.operation?.trim().toLowerCase();
  const from = filter.from && Number.isFinite(Date.parse(filter.from)) ? Date.parse(filter.from) : undefined;
  const to = filter.to && Number.isFinite(Date.parse(filter.to)) ? Date.parse(filter.to) : undefined;
  let lines = 0;
  let read = 0;
  let unreadable = 0;
  let matched = 0;
  let errors = 0;
  let warnings = 0;
  let first: string | undefined;
  let last: string | undefined;
  let groupsLeftOut = 0;
  const bySource = new Map<string, { type: string; lines: number; errors: number; warnings: number; lastError?: string; lastErrorAt?: string }>();
  const ops = new Map<string, { lines: number; errors: number }>();
  const hours = new Map<string, { lines: number; errors: number; warnings: number }>();
  const groups = new Map<string, CcgGroup>();
  const latest: CcgLine[] = [];
  return {
    add(line) {
      if (!line || !line.trim()) return;
      lines++;
      const p = parseCcgLine(line) as (CcgLine & { type?: string; logger?: string }) | undefined;
      if (!p) {
        unreadable++;
        return;
      }
      read++;
      const rank = RANK[p.level] ?? 2;
      if (rank < min) return;
      if (wantSource && !p.source.toLowerCase().includes(wantSource)) return;
      if (wantOp && !p.operation.toLowerCase().includes(wantOp)) return;
      const ms = p.time ? Date.parse(p.time) : NaN;
      if (from !== undefined && !(ms >= from)) return;
      if (to !== undefined && !(ms <= to)) return;
      if (wantText && !`${p.message}\n${p.exception ?? ''}`.toLowerCase().includes(wantText)) return;
      matched++;
      const isError = rank >= 4;
      const isWarn = rank === 3;
      if (isError) errors++;
      if (isWarn) warnings++;
      if (p.time) {
        if (!first || p.time < first) first = p.time;
        if (!last || p.time > last) last = p.time;
      }
      const sName = p.source || '(no source named)';
      const s = bySource.get(sName) ?? { type: p.type ?? '', lines: 0, errors: 0, warnings: 0 };
      s.lines++;
      if (isError) {
        s.errors++;
        if (!s.lastErrorAt || p.time >= s.lastErrorAt) {
          s.lastErrorAt = p.time;
          s.lastError = p.message.slice(0, 300);
        }
      }
      if (isWarn) s.warnings++;
      if (!s.type && p.type) s.type = p.type;
      bySource.set(sName, s);
      const opName = p.operation || '(none)';
      const op = ops.get(opName) ?? { lines: 0, errors: 0 };
      op.lines++;
      if (isError) op.errors++;
      ops.set(opName, op);
      if (Number.isFinite(ms)) {
        const hour = new Date(ms).toISOString().slice(0, 13);
        const h = hours.get(hour) ?? { lines: 0, errors: 0, warnings: 0 };
        h.lines++;
        if (isError) h.errors++;
        if (isWarn) h.warnings++;
        hours.set(hour, h);
      }
      // Errors and warnings are grouped; ordinary lines are only counted.
      if (isError || isWarn) {
        const firstCause = p.exception ? p.exception.split('\n')[0]!.slice(0, 160) : '';
        const pattern = logPattern(p.message || firstCause);
        const key = `${p.level}|${sName}|${opName}|${pattern}`;
        const g = groups.get(key);
        if (g) {
          g.count++;
          if (p.time && p.time < g.first) g.first = p.time;
          if (p.time && p.time > g.last) g.last = p.time;
        } else if (groups.size < MAX_GROUPS) {
          groups.set(key, { level: p.level, source: sName, operation: opName, logger: p.logger ?? '', pattern, count: 1, first: p.time, last: p.time, example: p.message.slice(0, 2000), exception: p.exception ? p.exception.split('\n').slice(0, 40).join('\n').slice(0, 6000) : undefined });
        } else groupsLeftOut++;
      }
      latest.push({ time: p.time, level: p.level, source: sName, operation: opName, message: p.message.slice(0, 1000), exception: p.exception ? p.exception.split('\n').slice(0, 12).join('\n').slice(0, 2000) : undefined });
      if (latest.length > MAX_LATEST * 2) latest.splice(0, latest.length - MAX_LATEST);
    },
    done() {
      const notes: string[] = [];
      if (!lines) notes.push('The file is empty.');
      else if (!read) notes.push('No line of this file is in the format of ccg.log (one JSON object per line). Check that it is the connector log of a Virtual Appliance.');
      else if (unreadable) notes.push(`${unreadable.toLocaleString('en-US')} of ${lines.toLocaleString('en-US')} lines are not in the ccg.log format and were skipped.`);
      if (groupsLeftOut) notes.push(`More than ${MAX_GROUPS.toLocaleString('en-US')} different errors and warnings; ${groupsLeftOut.toLocaleString('en-US')} further lines are counted but not grouped. Narrow the source or the period.`);
      notes.push('Read on this computer from the file you gave. Nothing from the log is stored or sent anywhere. Values that look like passwords, tokens or keys are hidden.');
      return {
        totals: { lines, read, unreadable, matched, errors, warnings, first, last, groups: groups.size, groupsLeftOut },
        bySource: [...bySource.entries()].map(([source, s]) => ({ source, ...s })).sort((a, b) => b.errors - a.errors || b.lines - a.lines),
        operations: [...ops.entries()].map(([operation, o]) => ({ operation, ...o })).sort((a, b) => b.errors - a.errors || b.lines - a.lines),
        byHour: [...hours.entries()].map(([hour, h]) => ({ hour, ...h })).sort((a, b) => a.hour.localeCompare(b.hour)).slice(-24 * 14),
        groups: [...groups.values()].sort((a, b) => (RANK[b.level] ?? 0) - (RANK[a.level] ?? 0) || b.count - a.count),
        latest: latest.slice(-MAX_LATEST).reverse(),
        notes,
      };
    },
  };
}

// ------------------------------------------------------------ what ISC recorded about sources

export interface SourceLogRow {
  when: string;
  source: string;
  kind: 'Aggregation' | 'Source change' | 'Provisioning' | 'Other event';
  status: string;
  what: string;
  detail: string;
  who: string;
}

export interface SourceLog {
  days: number;
  rows: SourceLogRow[];
  more: number;
  bySource: { source: string; type: string; aggregations: number; failedAggregations: number; lastAggregation?: string; lastAggregationStatus?: string; provisioningErrors: number; lastError?: string; cluster?: string; clusterStatus?: string }[];
  appliances: { cluster: string; client: string; status: string; alert: string; lastSeen?: string; sources: number }[];
  totals: { events: number; failed: number; provisioningErrors: number; sources: number; appliancesNotNormal: number };
  notes: string[];
}

const FAILED = /fail|error/i;
const text = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).filter(Boolean).join('; ') : typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${text(x)}`).join(', ') : String(v));

/**
 * One timeline of what ISC recorded about sources: aggregation and source events from the audit
 * log, provisioning that ended with an error, and how the Virtual Appliances are doing now.
 */
export async function sourceLog(t: Transport, o: { now?: Date; days?: number; source?: string; failedOnly?: boolean; onProgress?: (m: string) => void } = {}): Promise<SourceLog> {
  const now = o.now ?? new Date();
  const days = o.days ?? 2;
  const want = o.source?.trim();
  const notes: string[] = [];
  const since = ymd(now.getTime() - days * DAY);
  const rows: SourceLogRow[] = [];
  const MAX = 20_000;
  let more = 0;
  const push = (r: SourceLogRow) => {
    if (rows.length < MAX) rows.push(r);
    else more++;
  };

  o.onProgress?.('Reading sources and Virtual Appliances...');
  const by = new Map<string, SourceLog['bySource'][number]>();
  const clusterOfSource = new Map<string, string>();
  for await (const s of pageList(t, '/sources/v1', {})) {
    const name = String(s['name'] ?? s['id']);
    const cluster = str(obj(s['cluster'])['id']);
    if (cluster) clusterOfSource.set(name, cluster);
    by.set(name, { source: name, type: String(s['type'] ?? s['connectorName'] ?? ''), aggregations: 0, failedAggregations: 0, provisioningErrors: 0 });
  }
  const appliances: SourceLog['appliances'] = [];
  try {
    const clusters = new Map<string, { name: string; status: string }>();
    for await (const c of pageList(t, '/managed-clusters/v1', {})) clusters.set(String(c['id']), { name: String(c['name'] ?? c['id']), status: String(obj(c['clientStatus'] ?? {})['status'] ?? c['status'] ?? '') });
    const perCluster = new Map<string, number>();
    for (const c of clusterOfSource.values()) perCluster.set(c, (perCluster.get(c) ?? 0) + 1);
    for await (const c of pageList(t, '/managed-clients/v1', {})) {
      const cid = String(c['clusterId'] ?? '');
      appliances.push({ cluster: clusters.get(cid)?.name ?? cid, client: String(c['name'] ?? c['clientId'] ?? c['id'] ?? ''), status: String(c['status'] ?? ''), alert: String(c['alertKey'] ?? ''), lastSeen: str(c['lastSeen']), sources: perCluster.get(cid) ?? 0 });
    }
    for (const [name, cid] of clusterOfSource) {
      const row = by.get(name);
      if (!row) continue;
      row.cluster = clusters.get(cid)?.name ?? cid;
      const mine = appliances.filter((a) => a.cluster === row.cluster);
      row.clusterStatus = !mine.length ? 'no appliance listed' : mine.every((a) => a.status === 'NORMAL') ? 'NORMAL' : mine.map((a) => a.status).filter((x) => x !== 'NORMAL').join(', ');
    }
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot read Virtual Appliances (needs idn:remote-client:read), so their state is not shown.' : `Virtual Appliances could not be read: ${(e as Error).message}`);
  }

  o.onProgress?.('Reading source and aggregation events...');
  let events = 0;
  let failed = 0;
  const sourceClause = want ? ` AND (attributes.sourceName:${JSON.stringify(want)} OR target.name:${JSON.stringify(want)})` : '';
  try {
    for await (const e of pageSearch(t, ['events'], `created:>=${since} AND (operation:AGGREGATE OR type:SOURCE_MANAGEMENT)${sourceClause}`, { fields: ['created', 'name', 'action', 'technicalName', 'type', 'operation', 'status', 'actor', 'target', 'attributes'], max: 200_000 })) {
      const attrs = obj(e['attributes']);
      const source = str(attrs['sourceName']) ?? String(obj(e['target'])['name'] ?? '');
      if (want && source.toLowerCase() !== want.toLowerCase()) continue;
      events++;
      const status = String(e['status'] ?? '');
      const isFail = FAILED.test(status);
      if (isFail) failed++;
      const isAgg = String(e['operation'] ?? '') === 'AGGREGATE';
      const when = String(e['created'] ?? '');
      const row = by.get(source);
      if (row && isAgg && !/start/i.test(`${e['technicalName'] ?? ''} ${e['name'] ?? ''}`)) {
        row.aggregations++;
        if (isFail) row.failedAggregations++;
        if (!row.lastAggregation || when > row.lastAggregation) {
          row.lastAggregation = when;
          row.lastAggregationStatus = status;
        }
      }
      if (o.failedOnly && !isFail) continue;
      const detail = Object.entries(attrs)
        .filter(([k]) => !/^(pod|org|sourceName|sourceId|hostName|scope|accountUuid)$/i.test(k))
        .map(([k, v]) => `${k}: ${text(v)}`)
        .join(' | ');
      push({ when, source, kind: isAgg ? 'Aggregation' : 'Source change', status, what: String(e['name'] ?? e['action'] ?? e['technicalName'] ?? ''), detail: hideSecrets(detail).slice(0, 1500), who: String(obj(e['actor'])['name'] ?? '') });
    }
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot search events (needs sp:search:read), so aggregation and source events are not shown.' : `Events could not be read: ${(e as Error).message}`);
  }

  o.onProgress?.('Reading provisioning that ended with an error...');
  let provisioningErrors = 0;
  try {
    for await (const a of pageSearch(t, ['accountactivities'], `created:>=${since}${want ? ` AND sources:${JSON.stringify(want)}` : ''}`, { includeNested: false, fields: ['created', 'action', 'status', 'stage', 'errors', 'warnings', 'sources', 'recipient', 'requester', 'trackingNumber'], max: 1_000_000 })) {
      const errs = arr(a['errors']).map(text).filter(Boolean);
      const status = String(a['status'] ?? '');
      if (!errs.length && !/^(failed|error)$/i.test(status)) continue;
      provisioningErrors++;
      const sources = String(a['sources'] ?? '');
      for (const name of sources.split(',').map((x) => x.trim()).filter(Boolean)) {
        const row = by.get(name);
        if (!row) continue;
        row.provisioningErrors++;
        if (!row.lastError) row.lastError = (errs[0] ?? status).slice(0, 300);
      }
      push({ when: String(a['created'] ?? ''), source: sources, kind: 'Provisioning', status: status || 'error', what: `${String(a['action'] ?? 'Provisioning')} for ${String(obj(a['recipient'])['name'] ?? '?')}`, detail: hideSecrets(errs.join(' | ')).slice(0, 1500), who: String(obj(a['requester'])['name'] ?? '') });
    }
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot search account activities, so provisioning errors are not shown.' : `Provisioning activity could not be read: ${(e as Error).message}`);
  }

  rows.sort((a, b) => b.when.localeCompare(a.when));
  const bySource = [...by.values()].filter((r) => (!want || r.source.toLowerCase() === want.toLowerCase()) && (r.aggregations || r.provisioningErrors || r.clusterStatus)).sort((a, b) => b.failedAggregations + b.provisioningErrors - (a.failedAggregations + a.provisioningErrors) || a.source.localeCompare(b.source));
  notes.push('This is what ISC recorded: its own summary of each error, not the full connector log. For the detail behind a Virtual Appliance source, read its ccg.log in the tab next to this one.');
  if (more) notes.push(`${more.toLocaleString('en-US')} further entries are not listed; shorten the period or pick a source.`);
  return { days, rows, more, bySource, appliances, totals: { events, failed, provisioningErrors, sources: bySource.length, appliancesNotNormal: appliances.filter((a) => a.status && a.status !== 'NORMAL').length }, notes };
}
