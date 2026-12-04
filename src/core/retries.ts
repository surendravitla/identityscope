/**
 * Failures that went through on a later try.
 *
 * ISC does not mark a retry as a retry. Here a later change is the same change when the identity,
 * the source, the operation and the item (one attribute change, or the account itself) are equal.
 * A failed workflow run is retried when a later run of that workflow, for the same subject, completed.
 */
import { pageSearch, type Transport } from './transport.js';
import type { Cell } from './types.js';
import type { WorkflowRun } from './tenant.js';
import { failureOf } from './lab/workflow-health.js';

const DAY = 86_400_000;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type RetryResult = 'Still failing' | 'Part succeeded' | 'Succeeded later';

export interface RetryRow {
  first: string;
  action: string;
  person: string;
  source: string;
  item: string;
  error: string;
  result: RetryResult;
  tries: number;
  note: string;
}

export interface Retries {
  days: number;
  rows: RetryRow[];
  totals: { failed: number; later: number; part: number; still: number };
  notes: string[];
}

type Outcome = 'failed' | 'ok' | 'open';

function outcome(request: Record<string, unknown>, activity: Record<string, unknown>): Outcome {
  const own = str(obj(request['result'])['status']);
  const s = own ?? str(activity['status']) ?? '';
  if (/fail|error|reject/i.test(s)) return 'failed';
  if (!own && arr(activity['errors']).length) return 'failed';
  if (/commit|complete|success|finish/i.test(s)) return 'ok';
  return 'open';
}

/** The separate things one account request asks for: each attribute change, or the account when there is none. */
function itemsOf(request: Record<string, unknown>): string[] {
  const attrs = arr(request['attributeRequests']).map(obj);
  if (!attrs.length) return ['(the account)'];
  return attrs.map((a) => {
    const v = a['value'];
    const value = v === undefined || v === null ? '' : Array.isArray(v) ? v.join(', ') : String(v);
    return `${a['op'] ?? 'Set'}: ${a['name'] ?? '?'}${value ? ` = ${value}` : ''}`;
  });
}

/** "Create Account" and the account request's own "Create" are the same operation. */
const shortOp = (action: string | undefined): string => /^(create|modify|enable|disable|delete|unlock)\b/i.exec(action ?? '')?.[1] ?? action ?? '?';

interface Attempt {
  at: string;
  activity: string;
  outcome: Outcome;
  action: string;
  error: string;
}

export const RETRY_COLUMNS = ['First failed', 'Action', 'For', 'Source', 'Item', 'Error', 'Result', 'Tries'];
export const retryCells = (r: RetryRow): Cell[] => [`${r.first.replace('T', ' ').slice(0, 19)}Z`, r.action, r.person, r.source, r.item, r.error || null, r.result, r.note];

export async function provisioningRetries(t: Transport, o: { now?: Date; days?: number; since?: Date; max?: number; onProgress?: (m: string) => void } = {}): Promise<Retries> {
  const now = o.now ?? new Date();
  const days = o.days ?? 1;
  const max = o.max ?? 100_000;
  const from = o.since ? o.since.getTime() : now.getTime() - days * DAY;
  const notes: string[] = [];
  const groups = new Map<string, { person: string; source: string; op: string; item: string; attempts: Attempt[] }>();
  let read = 0;
  o.onProgress?.('Reading provisioning activity...');
  for await (const a of pageSearch(t, ['accountactivities'], `created:>=${ymd(from)}`, { includeNested: true, fields: ['id', 'action', 'recipient', 'accountRequests', 'created', 'status', 'errors', 'sources'], max })) {
    read++;
    if (read % 10_000 === 0) o.onProgress?.(`Reading provisioning activity... ${read.toLocaleString('en-US')}`);
    const created = String(a['created'] ?? '');
    if (!(Date.parse(created) >= from)) continue;
    const who = obj(a['recipient']);
    const person = String(who['name'] ?? who['id'] ?? '?');
    const requests = arr(a['accountRequests']).map(obj);
    // An activity that failed before ISC split it into account requests still counts, as one item.
    const list = requests.length ? requests : [{ op: shortOp(str(a['action'])), source: { name: str(a['sources']) ?? '?' } } as Record<string, unknown>];
    for (const r of list) {
      const source = str(obj(r['source'])['name']) ?? str(obj(r['provisioningTarget'])['name']) ?? '?';
      const op = shortOp(str(r['op']));
      const res = outcome(r, a);
      const error = [...arr(obj(r['result'])['errors']), ...arr(a['errors'])].map(String).find(Boolean) ?? '';
      for (const item of itemsOf(r)) {
        const key = `${who['id'] ?? person}|${source}|${op}|${item}`.toLowerCase();
        const g = groups.get(key) ?? { person, source, op, item, attempts: [] };
        g.attempts.push({ at: created, activity: String(a['id'] ?? created), outcome: res, action: str(a['action']) ?? op, error });
        groups.set(key, g);
      }
    }
  }
  if (read >= max) notes.push(`Stopped after ${max.toLocaleString('en-US')} activities; shorten the period for a full picture.`);

  const rows: RetryRow[] = [];
  const recoveredIn = new Set<string>();
  const open: { row: RetryRow; activity: string }[] = [];
  for (const g of groups.values()) {
    g.attempts.sort((x, y) => x.at.localeCompare(y.at));
    const firstFail = g.attempts.findIndex((x) => x.outcome === 'failed');
    if (firstFail < 0) continue;
    const f = g.attempts[firstFail]!;
    const after = g.attempts.slice(firstFail + 1);
    const good = after.find((x) => x.outcome === 'ok');
    const tries = g.attempts.length - firstFail - (good ? after.length - after.indexOf(good) - 1 : 0);
    const lastFail = [...g.attempts].reverse().find((x) => x.outcome === 'failed')!;
    const row: RetryRow = { first: f.at, action: f.action || g.op, person: g.person, source: g.source, item: g.item, error: lastFail.error || f.error, result: good ? 'Succeeded later' : 'Still failing', tries, note: '' };
    if (good) {
      row.note = `${tries === 2 ? '2nd' : tries === 3 ? '3rd' : `${tries}th`} try, ${good.at.replace('T', ' ').slice(0, 16)}`;
      recoveredIn.add(f.activity);
    } else {
      row.note = tries === 1 ? '1 try' : `${tries} tries, last ${g.attempts[g.attempts.length - 1]!.at.replace('T', ' ').slice(0, 16)}`;
      open.push({ row, activity: f.activity });
    }
    rows.push(row);
  }
  // Items that failed in the same activity as one that later went through.
  for (const x of open) {
    if (!recoveredIn.has(x.activity)) continue;
    x.row.result = 'Part succeeded';
    x.row.note = `Other items of this request went through; this one did not (${x.row.note})`;
  }
  const rank: Record<RetryResult, number> = { 'Still failing': 0, 'Part succeeded': 1, 'Succeeded later': 2 };
  rows.sort((a, b) => rank[a.result] - rank[b.result] || b.first.localeCompare(a.first));
  const count = (r: RetryResult) => rows.filter((x) => x.result === r).length;
  notes.push('A later change counts as the same one only when the identity, the source, the operation and the item are the same. ISC does not label retries, so this match is IdentityScope\'s own.');
  return { days, rows, totals: { failed: rows.length, later: count('Succeeded later'), part: count('Part succeeded'), still: count('Still failing') }, notes };
}

// ------------------------------------------------------------ workflow runs

/** Who or what a run was about, from its trigger input: an identity when one is named, otherwise the whole input. */
export function subjectOf(input: unknown): { key: string; label: string } {
  const i = obj(input);
  for (const k of ['identity', 'requestedFor', 'recipient', 'account', 'source']) {
    const v = obj(i[k]);
    const id = str(v['id']) ?? str(v['name']);
    if (id) return { key: `${k}:${id}`, label: str(v['name']) ?? id };
  }
  for (const k of ['identityId', 'accountId', 'id']) {
    const id = str(i[k]);
    if (id) return { key: `${k}:${id}`, label: id };
  }
  const text = JSON.stringify(input ?? null);
  return { key: `input:${text}`, label: text === 'null' || text === '{}' ? '(no input)' : 'same input' };
}

export type RunRetry = 'Still failing' | 'Succeeded later' | 'No later run' | 'Not checked';

export interface RunRetryRow {
  workflow: string;
  started: string;
  subject: string;
  step: string;
  result: RunRetry;
  later: string;
  id: string;
}

function triggerOf(history: unknown): unknown {
  const doc = obj(history);
  const direct = obj(doc['trigger'])['input'] ?? doc['input'];
  if (direct !== undefined) return direct;
  const events = (Array.isArray(history) ? history : arr(doc['history'])).map(obj);
  for (const e of events) {
    if (!/ExecutionStarted/.test(String(e['type'] ?? ''))) continue;
    const a = obj(e['attributes']);
    return a['input'] ?? a['trigger'];
  }
  return undefined;
}

/**
 * For each failed run: did a later run of the same workflow, for the same subject, complete?
 * Reads the history of the failed runs and of the runs after them, up to `budget` histories.
 */
export async function workflowRetries(t: Transport, failed: WorkflowRun[], runs: WorkflowRun[], o: { budget?: number; onProgress?: (m: string) => void } = {}): Promise<{ rows: RunRetryRow[]; totals: { failed: number; later: number; still: number; none: number; unchecked: number }; notes: string[] }> {
  let budget = o.budget ?? 150;
  const notes: string[] = [];
  const cache = new Map<string, unknown>();
  const history = async (id: string): Promise<unknown> => {
    if (cache.has(id)) return cache.get(id);
    if (budget <= 0 || !/^[A-Za-z0-9-]+$/.test(id)) return undefined;
    budget--;
    let h: unknown;
    try {
      h = (await t.request({ method: 'GET', path: `/workflow-executions/v1/${id}/history-v2` })).data;
    } catch {
      try {
        h = (await t.request({ method: 'GET', path: `/workflow-executions/v1/${id}/history` })).data;
      } catch {
        h = undefined;
      }
    }
    cache.set(id, h);
    return h;
  };
  const rows: RunRetryRow[] = [];
  let n = 0;
  for (const f of failed) {
    o.onProgress?.(`Checking later runs... ${++n} of ${failed.length}`);
    const h = await history(f.id);
    const base: RunRetryRow = { workflow: f.workflow, started: f.started ?? '', subject: '', step: '', result: 'Not checked', later: '', id: f.id };
    if (h === undefined) {
      rows.push(base);
      continue;
    }
    const subject = subjectOf(triggerOf(h));
    base.subject = subject.label;
    base.step = failureOf(h).step;
    const later = runs
      .filter((r) => r.workflowId === f.workflowId && r.workflow === f.workflow && r.id !== f.id && String(r.started ?? '') > String(f.started ?? ''))
      .sort((a, b) => String(a.started ?? '').localeCompare(String(b.started ?? '')));
    let same = 0;
    let unread = false;
    for (const r of later.slice(0, 20)) {
      const rh = await history(r.id);
      if (rh === undefined) {
        unread = true;
        break;
      }
      if (subjectOf(triggerOf(rh)).key !== subject.key) continue;
      same++;
      if (/complet|success/i.test(r.status ?? '')) {
        base.result = 'Succeeded later';
        base.later = `${(r.started ?? '').replace('T', ' ').slice(0, 16)}, same ${subject.key.startsWith('input:') ? 'input' : subject.key.split(':')[0]}`;
        break;
      }
    }
    if (base.result !== 'Succeeded later') {
      if (unread) base.result = 'Not checked';
      else if (same) {
        base.result = 'Still failing';
        base.later = `${same} more run${same === 1 ? '' : 's'}, none completed`;
      } else base.result = 'No later run';
    }
    rows.push(base);
  }
  const count = (r: RunRetry) => rows.filter((x) => x.result === r).length;
  if (count('Not checked')) notes.push(`${count('Not checked')} failed run(s) were not checked for a later run: their history could not be read, or the limit of histories for one check was reached.`);
  notes.push('A later run counts as a retry when it is the same workflow and its trigger input names the same identity, account or source (or is the same input when it names none).');
  return { rows, totals: { failed: rows.length, later: count('Succeeded later'), still: count('Still failing'), none: count('No later run'), unchecked: count('Not checked') }, notes };
}
