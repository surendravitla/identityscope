/**
 * Manual tasks (work items) that are still open. ISC lists them for one owner at a time, so the
 * owners to ask have to be chosen: source owners, governance group members and named identities.
 * Read-only: tasks are listed, never completed, forwarded or approved.
 */
import { peopleById } from './operations-watch.js';
import { plainReason } from './plain.js';
import { pageList, type Transport } from './transport.js';

const DAY = 86_400_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ID = /^[A-Za-z0-9-]{1,64}$/;

export interface TaskRow {
  id: string;
  task: string;
  /** Who the change is for, from the task's own details. Empty when ISC does not record it. */
  forWhom: string;
  forLeft: boolean;
  owner: string;
  ownerLeft: boolean;
  requestedBy: string;
  created: string | null;
  days: number | null;
  items: number;
  findings: string[];
  level: 'bad' | 'warn' | '';
}
export interface ManualTasks {
  rows: TaskRow[];
  perOwner: { owner: string; open: number; oldestDays: number | null }[];
  totals: { owners: number; open: number; old: number; forLeavers: number; ownerLeft: number };
  /** What was asked, for the line at the top of the page. */
  asked: { sourceOwners: number; groupMembers: number; named: number; skipped: number };
  notes: string[];
}

export interface TaskOptions {
  now?: Date;
  /** A task is flagged once it has been open this many days. */
  olderDays?: number;
  sourceOwners?: boolean;
  groupMembers?: boolean;
  identityIds?: string[];
  maxOwners?: number;
  onProgress?: (m: string) => void;
}

export async function manualTasks(t: Transport, o: TaskOptions = {}): Promise<ManualTasks> {
  const now = o.now ?? new Date();
  const older = o.olderDays ?? 3;
  const notes: string[] = [];
  const owners = new Map<string, string>();
  const asked = { sourceOwners: 0, groupMembers: 0, named: 0, skipped: 0 };
  const add = (id: unknown, name: unknown, kind: 'sourceOwners' | 'groupMembers' | 'named') => {
    const key = String(id ?? '');
    if (!ID.test(key)) return;
    if (!owners.has(key)) asked[kind]++;
    if (!owners.has(key)) owners.set(key, String(name ?? key));
  };
  for (const id of o.identityIds ?? []) add(id, id, 'named');
  if (o.sourceOwners !== false) {
    o.onProgress?.('Reading source owners...');
    try {
      for await (const s of pageList(t, '/sources/v1', {})) add(obj(s['owner'])['id'], obj(s['owner'])['name'], 'sourceOwners');
    } catch (e) {
      notes.push(`Source owners could not be read (${plainReason(e)}).`);
    }
  }
  if (o.groupMembers !== false) {
    o.onProgress?.('Reading governance group members...');
    try {
      const groups: Record<string, unknown>[] = [];
      for await (const g of pageList(t, '/workgroups/v1', {})) groups.push(g);
      for (const g of groups.slice(0, 500)) {
        if (g['memberCount'] === 0) continue;
        try {
          for await (const m of pageList(t, `/workgroups/v1/${encodeURIComponent(String(g['id']))}/members`, {})) add(m['id'], m['name'], 'groupMembers');
        } catch {
          /* a group whose members cannot be read adds nobody */
        }
      }
    } catch (e) {
      notes.push(`Governance groups could not be read (${plainReason(e)}).`);
    }
  }

  const max = o.maxOwners ?? 1000;
  const list = [...owners.keys()].slice(0, max);
  asked.skipped = owners.size - list.length;
  if (asked.skipped) notes.push(`${owners.size} possible owners; tasks were read for the first ${max}.`);

  const seen = new Map<string, Record<string, unknown>>();
  let failed = 0;
  let firstError: unknown;
  for (const [i, ownerId] of list.entries()) {
    if (i % 10 === 0) o.onProgress?.(`Reading tasks (${i + 1} of ${list.length} owners)...`);
    try {
      for (let offset = 0; offset < 5000; offset += 250) {
        const res = await t.request({ method: 'GET', path: '/work-items/v1', query: { ownerId, limit: 250, offset } });
        const page = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
        for (const w of page) if (w['id'] && !seen.has(String(w['id']))) seen.set(String(w['id']), w);
        if (page.length < 250) break;
      }
    } catch (e) {
      failed++;
      firstError ??= e;
    }
  }
  // Refused for everyone: the sign-in cannot read other people's tasks at all.
  if (list.length && failed === list.length) throw Object.assign(new Error(`ISC did not return the tasks of any owner (${plainReason(firstError)}). Reading other people's tasks needs an org admin's sign-in or token.`), { status: (firstError as { status?: number }).status ?? 403 });
  if (failed) notes.push(`The tasks of ${failed} of ${list.length} owners could not be read (${plainReason(firstError)}).`);

  const open = [...seen.values()].filter((w) => w['state'] === undefined || w['state'] === null || w['state'] === 'Pending');
  const targetIds = open.flatMap((w) => arr(w['remediationItems']).map((r) => String(obj(r)['targetId'] ?? ''))).filter((x) => ID.test(x));
  const people = await peopleById(t, [...open.map((w) => String(w['ownerId'] ?? '')), ...targetIds], o.onProgress);

  const rows = open.map((w): TaskRow => {
    const rem = arr(w['remediationItems']).map(obj);
    const app = arr(w['approvalItems']).map(obj);
    const target = rem.map((r) => String(r['targetId'] ?? '')).find((x) => people.has(x));
    const forWhom = (target ? people.get(target)!.name : undefined) ?? str(rem[0]?.['targetDisplayName']) ?? str(rem[0]?.['targetName']) ?? str(app[0]?.['account']) ?? '';
    const forLeft = target ? !people.get(target)!.active : false;
    const ownerId = String(w['ownerId'] ?? '');
    const op = people.get(ownerId);
    const ownerLeft = Boolean(ownerId) && (!op || !op.active);
    const ms = Date.parse(String(w['created'] ?? ''));
    const days = Number.isFinite(ms) ? Math.max(0, Math.floor((now.getTime() - ms) / DAY)) : null;
    const findings: string[] = [];
    let level: TaskRow['level'] = '';
    if (forLeft) {
      findings.push('For an identity who has left');
      level = 'bad';
    }
    if (ownerLeft) {
      findings.push(op ? 'Held by someone who has left' : 'The holder is not found in ISC');
      level = 'bad';
    }
    if (days !== null && days >= older) {
      findings.push(`Waiting ${days} days`);
      if (!level) level = days >= Math.max(7, older) ? 'bad' : 'warn';
    }
    return {
      id: String(w['id']),
      task: str(w['description']) ?? str(w['name']) ?? 'Task',
      forWhom,
      forLeft,
      owner: op?.name ?? str(w['ownerName']) ?? owners.get(ownerId) ?? '',
      ownerLeft,
      requestedBy: str(w['requesterDisplayName']) ?? '',
      created: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      days,
      items: rem.length + app.length,
      findings,
      level,
    };
  });
  rows.sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || a.task.localeCompare(b.task));
  const by = new Map<string, { open: number; oldest: number | null }>();
  for (const r of rows) {
    const k = r.owner || '(no holder recorded)';
    const c = by.get(k) ?? { open: 0, oldest: null };
    c.open++;
    if (r.days !== null) c.oldest = Math.max(c.oldest ?? 0, r.days);
    by.set(k, c);
  }
  return {
    rows,
    perOwner: [...by.entries()].map(([owner, c]) => ({ owner, open: c.open, oldestDays: c.oldest })).sort((a, b) => b.open - a.open || a.owner.localeCompare(b.owner)),
    totals: { owners: list.length, open: rows.length, old: rows.filter((r) => (r.days ?? 0) >= Math.max(7, older)).length, forLeavers: rows.filter((r) => r.forLeft).length, ownerLeft: rows.filter((r) => r.ownerLeft).length },
    asked,
    notes,
  };
}

export const TASK_COLUMNS = ['Task', 'For', 'Waiting on', 'Requested by', 'Created', 'Open for (days)', 'Findings'];
export const taskCells = (m: ManualTasks): (string | number | null)[][] => m.rows.map((r) => [r.task, r.forWhom || null, r.owner || null, r.requestedBy || null, r.created ? `${r.created.replace('T', ' ').slice(0, 19)}Z` : null, r.days, r.findings.join('; ') || null]);
