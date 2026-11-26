/**
 * Workflow health over time: runs and failures per workflow per week, and
 * failure causes grouped (read from the history of failed runs, with IDs,
 * numbers and names taken out so the same problem groups together).
 * Read-only.
 */
import { pageList, type Transport } from '../transport.js';

export interface WorkflowTrend {
  id: string;
  name: string;
  enabled: boolean;
  runs: number;
  failed: number;
  /** Failure rate in percent, null without runs. */
  rate: number | null;
  /** Per week, oldest first: runs and failures. */
  weeks: { runs: number; failed: number }[];
  lastRun?: string;
  lastStatus?: string;
  flags: string[];
  topCause?: string;
  /** The run list stopped at the limit, so older runs are not counted. */
  capped: boolean;
}

export interface FailureCause {
  workflow: string;
  step: string;
  cause: string;
  runs: number;
  last: string;
}

export interface WorkflowHealth {
  days: number;
  workflows: WorkflowTrend[];
  causes: FailureCause[];
  totals: { workflows: number; runs: number; failed: number; failingEveryRun: number; worse: number; quiet: number; historiesRead: number; historiesMissing: number };
  notes: string[];
}

/** Takes IDs, numbers, emails and quoted values out of an error so the same problem groups together. */
export function normalizeError(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b[0-9a-f]{20,}\b/gi, '<id>')
    .replace(/"[^"]{1,80}"|'[^']{1,80}'/g, '"…"')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b/g, '<time>')
    .replace(/(?<![A-Za-z])\d{3,}(?![A-Za-z])/g, (m) => (/^[1-5]\d\d$/.test(m) ? m : '#'))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function findText(o: unknown, depth = 0): string | undefined {
  if (depth > 4 || !o || typeof o !== 'object') return undefined;
  const entries = Object.entries(o as Record<string, unknown>);
  for (const [k, v] of entries) if (typeof v === 'string' && v.trim() && /error|failure|reason|message|cause|detail/i.test(k)) return v;
  for (const [, v] of entries) {
    const r = findText(v, depth + 1);
    if (r) return r;
  }
  return undefined;
}

/** The failing step and error text in a history-v2 document. */
export function failureOf(h: unknown): { step: string; message: string } {
  const doc = (h ?? {}) as Record<string, unknown>;
  const events = (Array.isArray(doc['history']) ? doc['history'] : Array.isArray(h) ? h : []) as Record<string, unknown>[];
  let found: { step: string; message: string } | undefined;
  for (const e of events) {
    if (!/fail|error|timed ?out|terminat/i.test(String(e['type'] ?? ''))) continue;
    const a = (e['attributes'] ?? {}) as Record<string, unknown>;
    const step = String(a['displayName'] ?? a['stepName'] ?? a['technicalName'] ?? e['stepName'] ?? '');
    const message = findText(a) ?? findText(e) ?? '';
    if (message || step) found = { step: step || found?.step || '', message: message || found?.message || '' };
  }
  return found ?? { step: '', message: findText(doc['error'] ?? doc['failure']) ?? '' };
}

const isFailed = (s: unknown) => /fail/i.test(String(s ?? ''));

export async function workflowHealth(
  t: Transport,
  o: { days?: number; maxRuns?: number; maxHistories?: number; now?: Date; onProgress?: (m: string) => void } = {},
): Promise<WorkflowHealth> {
  const days = Math.min(Math.max(o.days ?? 30, 7), 90);
  const maxRuns = Math.min(Math.max(o.maxRuns ?? 500, 50), 2000);
  const maxHistories = Math.min(Math.max(o.maxHistories ?? 100, 0), 500);
  const now = (o.now ?? new Date()).getTime();
  const since = now - days * 86_400_000;
  const weeks = Math.ceil(days / 7);
  const notes: string[] = [];
  o.onProgress?.('Reading workflows...');
  const wfs: Record<string, unknown>[] = [];
  for await (const w of pageList(t, '/workflows/v1', {})) wfs.push(w);
  const trends: WorkflowTrend[] = [];
  const failedRuns: { wf: WorkflowTrend; id: string; at: string }[] = [];
  for (const [i, w] of wfs.entries()) {
    o.onProgress?.(`Reading runs... ${i + 1} of ${wfs.length} workflows`);
    const id = String(w['id'] ?? '');
    const tr: WorkflowTrend = { id, name: String(w['name'] ?? id), enabled: w['enabled'] === true, runs: 0, failed: 0, rate: null, weeks: Array.from({ length: weeks }, () => ({ runs: 0, failed: 0 })), flags: [], capped: false };
    trends.push(tr);
    if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
    let read = 0;
    let newest = -Infinity;
    try {
      for await (const r of pageList(t, `/workflows/v1/${id}/executions`, {})) {
        if (++read > maxRuns) {
          tr.capped = true;
          break;
        }
        const at = Date.parse(String(r['startTime'] ?? ''));
        if (!Number.isFinite(at)) continue;
        if (at > newest) {
          newest = at;
          tr.lastRun = String(r['startTime']);
          tr.lastStatus = String(r['status'] ?? '');
        }
        if (at < since || at > now) continue;
        const wk = Math.min(weeks - 1, Math.floor((at - since) / (7 * 86_400_000)));
        tr.runs++;
        tr.weeks[wk]!.runs++;
        if (isFailed(r['status'])) {
          tr.failed++;
          tr.weeks[wk]!.failed++;
          failedRuns.push({ wf: tr, id: String(r['id'] ?? ''), at: String(r['startTime']) });
        }
      }
    } catch (e) {
      if ((e as { status?: number }).status !== 403 && (e as { status?: number }).status !== 404) throw e;
      tr.flags.push('Runs could not be read');
    }
    tr.rate = tr.runs ? Math.round((tr.failed / tr.runs) * 1000) / 10 : null;
    if (tr.runs >= 3 && tr.failed === tr.runs) tr.flags.push('Fails every run');
    const last = tr.weeks[weeks - 1]!;
    const before = tr.weeks.slice(0, -1).reduce((s, x) => ({ runs: s.runs + x.runs, failed: s.failed + x.failed }), { runs: 0, failed: 0 });
    if (last.runs >= 3 && before.runs >= 3 && last.failed / last.runs - before.failed / before.runs >= 0.2) tr.flags.push('Failing more this week');
    if (tr.enabled && tr.runs === 0) tr.flags.push(`Enabled, no runs in ${days} days`);
    if (isFailed(tr.lastStatus) && !tr.flags.includes('Fails every run')) tr.flags.push('Last run failed');
  }
  // Causes: the newest failed runs first, up to the limit.
  failedRuns.sort((a, b) => b.at.localeCompare(a.at));
  const groups = new Map<string, FailureCause>();
  let historiesRead = 0;
  let historiesMissing = 0;
  for (const [i, f] of failedRuns.slice(0, maxHistories).entries()) {
    if (!/^[A-Za-z0-9-]+$/.test(f.id)) continue;
    o.onProgress?.(`Reading why runs failed... ${i + 1} of ${Math.min(failedRuns.length, maxHistories)}`);
    let h: unknown;
    try {
      h = (await t.request({ method: 'GET', path: `/workflow-executions/v1/${f.id}/history-v2` })).data;
      historiesRead++;
    } catch (e) {
      const st = (e as { status?: number }).status;
      if (st !== 404 && st !== 403) throw e;
      historiesMissing++;
      continue;
    }
    const fl = failureOf(h);
    const cause = fl.message ? normalizeError(fl.message) : 'No error text in the run history';
    const key = `${f.wf.id}\u0000${fl.step}\u0000${cause}`;
    const g = groups.get(key) ?? { workflow: f.wf.name, step: fl.step, cause, runs: 0, last: f.at };
    g.runs++;
    if (f.at > g.last) g.last = f.at;
    groups.set(key, g);
  }
  const causes = [...groups.values()].sort((a, b) => b.runs - a.runs || b.last.localeCompare(a.last));
  for (const tr of trends) {
    const top = causes.find((c) => c.workflow === tr.name);
    if (top) tr.topCause = `${top.step ? `${top.step}: ` : ''}${top.cause}`;
  }
  if (failedRuns.length > maxHistories) notes.push(`Causes come from the newest ${maxHistories} of ${failedRuns.length} failed runs.`);
  if (historiesMissing) notes.push(`${historiesMissing} failed run${historiesMissing === 1 ? ' has' : 's have'} no history any more (ISC keeps it 90 days) or it could not be read.`);
  if (trends.some((x) => x.capped)) notes.push(`For workflows with more than ${maxRuns} runs, only the newest ${maxRuns} were read.`);
  trends.sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.failed - a.failed || a.name.localeCompare(b.name));
  return {
    days,
    workflows: trends,
    causes,
    totals: {
      workflows: trends.length,
      runs: trends.reduce((s, x) => s + x.runs, 0),
      failed: trends.reduce((s, x) => s + x.failed, 0),
      failingEveryRun: trends.filter((x) => x.flags.includes('Fails every run')).length,
      worse: trends.filter((x) => x.flags.includes('Failing more this week')).length,
      quiet: trends.filter((x) => x.flags.some((f) => f.startsWith('Enabled, no runs'))).length,
      historiesRead,
      historiesMissing,
    },
    notes,
  };
}
