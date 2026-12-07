/**
 * Event trigger subscriptions and whether their deliveries arrive. ISC keeps the result of a
 * delivery for 24 hours (48 for a failure) and returns the latest 2,000 at most, so the counts
 * per day are kept by the caller and handed back in as history. Read-only (GET).
 */
import { plainReason } from './plain.js';
import { pageList, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Per subscription ID and day (UTC): deliveries that worked and that failed. */
export type DeliveryDays = Record<string, Record<string, { ok: number; failed: number }>>;

export interface SubscriptionRow {
  id: string;
  name: string;
  event: string;
  sentTo: string;
  enabled: boolean;
  /** null when ISC's delivery results could not be read. */
  delivered: number | null;
  failed: number | null;
  waiting: number | null;
  last: string | null;
  findings: string[];
  level: 'bad' | 'warn' | 'info' | '';
}
export interface FailedDelivery {
  subscriptionId: string;
  subscription: string;
  when: string;
  event: string;
  error: string;
}
export interface TriggerDeliveries {
  rows: SubscriptionRow[];
  failures: FailedDelivery[];
  /** What this read saw, per subscription and day. The caller keeps it. */
  days: DeliveryDays;
  totals: { subscriptions: number; on: number; failing: number; quiet: number; read: number };
  /** The read hit ISC's limit, so older deliveries of the window are missing. */
  capped: boolean;
  notes: string[];
}

const SENT_TO: Record<string, string> = { HTTP: 'Web address', EVENTBRIDGE: 'Event bus (Amazon EventBridge)', WORKFLOW: 'Workflow', INLINE: 'Inline script', SCRIPT: 'Script' };

/** idn:identity-attributes-changed -> Identity attributes changed */
export function eventInWords(triggerId: string): string {
  const w = triggerId.replace(/^[a-z]+:/, '').replace(/[-_]+/g, ' ').trim();
  return (w.charAt(0).toUpperCase() + w.slice(1)).replace(/\bva\b/gi, 'VA').replace(/\bsod\b/gi, 'SoD');
}

/** Adds what one read saw to what was kept. A day is read several times, so the larger count stands. */
export function mergeDays(kept: DeliveryDays, seen: DeliveryDays, now: Date, keepDays = 120): DeliveryDays {
  const oldest = ymd(now.getTime() - keepDays * DAY);
  const out: DeliveryDays = {};
  for (const src of [kept, seen])
    for (const [sub, days] of Object.entries(src))
      for (const [day, c] of Object.entries(days)) {
        if (day < oldest) continue;
        const cell = ((out[sub] ??= {})[day] ??= { ok: 0, failed: 0 });
        cell.ok = Math.max(cell.ok, c.ok);
        cell.failed = Math.max(cell.failed, c.failed);
      }
  return out;
}

/**
 * A subscription that fired on at least four days of the two weeks before last week and not at
 * all in the last seven days. Needs 14 days of kept counts for the tenant; returns the number
 * of days since the last delivery, or undefined.
 */
export function goneQuiet(days: Record<string, { ok: number; failed: number }> | undefined, firstKept: string | undefined, now: Date): number | undefined {
  if (!days || !firstKept || firstKept > ymd(now.getTime() - 14 * DAY)) return undefined;
  const fired = Object.entries(days).filter(([, c]) => c.ok + c.failed > 0).map(([d]) => d).sort();
  if (!fired.length) return undefined;
  const last = fired[fired.length - 1]!;
  if (last > ymd(now.getTime() - 7 * DAY)) return undefined;
  const from = ymd(now.getTime() - 21 * DAY);
  const to = ymd(now.getTime() - 7 * DAY);
  if (fired.filter((d) => d >= from && d <= to).length < 4) return undefined;
  return Math.round((Date.parse(ymd(now.getTime())) - Date.parse(last)) / DAY);
}

export async function triggerDeliveries(t: Transport, o: { now?: Date; history?: DeliveryDays; firstKept?: string; onProgress?: (m: string) => void } = {}): Promise<TriggerDeliveries> {
  const now = o.now ?? new Date();
  const notes: string[] = [];
  o.onProgress?.('Reading event trigger subscriptions...');
  const subs: Record<string, unknown>[] = [];
  for await (const s of pageList(t, '/trigger-subscriptions/v1', {})) subs.push(s);

  o.onProgress?.('Reading delivery results...');
  const seen: { sub: string; name: string; trigger: string; created: string; done: boolean; error?: string }[] = [];
  let readable = true;
  let capped = false;
  try {
    for (let offset = 0; offset < 2000; offset += 250) {
      const res = await t.request({ method: 'GET', path: '/trigger-invocations/v1/status', query: { limit: 250, offset }, experimental: true });
      const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
      for (const x of page) {
        // Test deliveries are started by hand and say nothing about the real ones.
        if (x['type'] === 'TEST') continue;
        const error = obj(obj(x['completeInvocationInput'])['localizedError']);
        seen.push({ sub: String(x['subscriptionId'] ?? ''), name: String(x['subscriptionName'] ?? ''), trigger: String(x['triggerId'] ?? ''), created: String(x['created'] ?? ''), done: Boolean(x['completed']), error: 'message' in error || 'locale' in error ? String(error['message'] ?? 'Failed, no reason recorded') : undefined });
      }
      if (page.length < 250) break;
      if (offset + 250 >= 2000) capped = true;
    }
  } catch (e) {
    readable = false;
    notes.push(`ISC's delivery results could not be read (${plainReason(e)}). The subscriptions are listed without counts.`);
  }

  const days: DeliveryDays = {};
  for (const x of seen) {
    const ms = Date.parse(x.created);
    if (!x.sub || !Number.isFinite(ms) || (!x.error && !x.done)) continue;
    const cell = ((days[x.sub] ??= {})[ymd(ms)] ??= { ok: 0, failed: 0 });
    if (x.error) cell.failed++;
    else cell.ok++;
  }
  const all = mergeDays(o.history ?? {}, days, now);
  const firstKept = o.firstKept;

  const rows = subs.map((s): SubscriptionRow => {
    const id = String(s['id']);
    const mine = seen.filter((x) => x.sub === id);
    const failed = mine.filter((x) => x.error).length;
    const delivered = mine.filter((x) => !x.error && x.done).length;
    const enabled = s['enabled'] !== false;
    const lastSeen = mine.filter((x) => !x.error && x.done).map((x) => x.created).sort().pop();
    const lastDay = Object.entries(all[id] ?? {}).filter(([, c]) => c.ok > 0).map(([d]) => d).sort().pop();
    const findings: string[] = [];
    let level: SubscriptionRow['level'] = '';
    if (!enabled) {
      findings.push('Switched off');
      level = 'info';
    } else if (readable) {
      if (failed && !delivered) {
        findings.push(`Every delivery failed (${failed} in the last 48 hours)`);
        level = 'bad';
      } else if (failed) {
        findings.push(`${failed} of ${failed + delivered} failed`);
        level = 'warn';
      }
      const quiet = failed + delivered === 0 ? goneQuiet(all[id], firstKept, now) : undefined;
      if (quiet !== undefined) {
        findings.push(`Gone quiet: no delivery for ${quiet} days, and it used to fire most weeks`);
        level = 'warn';
      }
    }
    const type = String(s['type'] ?? '');
    return {
      id,
      name: String(s['name'] ?? id),
      event: str(s['triggerName']) ?? eventInWords(String(s['triggerId'] ?? '')),
      sentTo: SENT_TO[type] ?? (type || 'Not set'),
      enabled,
      delivered: readable ? delivered : null,
      failed: readable ? failed : null,
      waiting: readable ? mine.filter((x) => !x.error && !x.done).length : null,
      last: lastSeen ?? (lastDay ? lastDay : null),
      findings,
      level,
    };
  });
  const order = { bad: 0, warn: 1, '': 2, info: 3 };
  rows.sort((a, b) => order[a.level] - order[b.level] || a.name.localeCompare(b.name));
  const names = new Map(rows.map((r) => [r.id, r]));
  const failures = seen
    .filter((x) => x.error)
    .map((x): FailedDelivery => ({ subscriptionId: x.sub, subscription: names.get(x.sub)?.name ?? x.name, when: x.created, event: names.get(x.sub)?.event ?? eventInWords(x.trigger), error: x.error! }))
    .sort((a, b) => b.when.localeCompare(a.when));
  if (capped) notes.push('ISC returns the latest 2,000 deliveries at most and this tenant has more, so the counts are a lower limit.');
  if (readable) notes.push('Results are read for the last 24 hours, and for the last 48 where a delivery went wrong. Test deliveries are left out. The content of an event is not kept.');
  return {
    rows,
    failures,
    days,
    totals: { subscriptions: rows.length, on: rows.filter((r) => r.enabled).length, failing: rows.filter((r) => r.enabled && (r.failed ?? 0) > 0).length, quiet: rows.filter((r) => r.findings.some((f) => f.startsWith('Gone quiet'))).length, read: seen.length },
    capped,
    notes,
  };
}

export const DELIVERY_COLUMNS = ['Subscription', 'Event', 'Sent to', 'On', 'Delivered (24 h)', 'Failed (48 h)', 'Last delivery', 'Findings'];
export const deliveryCells = (d: TriggerDeliveries): (string | number | null)[][] =>
  d.rows.map((r) => [r.name, r.event, r.sentTo, r.enabled ? 'on' : 'off', r.delivered, r.failed, r.last ? (r.last.length > 10 ? `${r.last.replace('T', ' ').slice(0, 19)}Z` : r.last) : null, r.findings.join('; ') || null]);
