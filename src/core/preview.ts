/**
 * - Joiner and leaver preview: who starts or ends in the coming days, with what their identity
 *   profile's lifecycle states are set to do. Before the day, not after.
 * - Stuck requests: access requests still running after some hours, with the phase each is in,
 *   next to the sources ISC keeps re-sending the same change to at the same time.
 *
 * Read-only.
 */
import { parseLoginDate } from './insights.js';
import { lifecycleSettings, type LifecycleRow } from './model-insights.js';
import { provisioningLoops } from './operations-watch.js';
import { pageList, pageSearch, type Transport } from './transport.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const ATTRIBUTE = /^[A-Za-z0-9_]{1,100}$/;

export interface UpcomingPerson {
  kind: 'Starts' | 'Ends';
  date: string;
  inDays: number;
  person: string;
  email?: string;
  manager?: string;
  profile: string;
  lifecycle: string;
  /** What the person's present lifecycle state is set to do. */
  stateNow: string;
  accounts: number | null;
  access: number | null;
  findings: string[];
}

const describe = (r: LifecycleRow | undefined) => (!r ? 'not a lifecycle state of the profile' : `${r.enabled ? '' : 'state is switched off; '}accounts: ${r.accounts || 'unchanged'}; ${r.removesAccess ? 'removes all access' : 'keeps access'}${r.grants ? `; grants ${r.grants} access profile${r.grants === 1 ? '' : 's'}` : ''}`);

/**
 * People whose start date or end date falls in the next days. ISC decides the lifecycle state from
 * the identity profile's mapping; this shows the date, the state the person is in now and what the
 * states of the profile do, so surprises show before the day.
 */
export async function jmlPreview(t: Transport, o: { now?: Date; days?: number; startDateAttribute?: string; endDateAttribute?: string; query?: string; onProgress?: (m: string) => void } = {}): Promise<{ days: number; startAttribute: string; endAttribute: string; rows: UpcomingPerson[]; perDay: { day: string; starts: number; ends: number }[]; states: LifecycleRow[]; totals: { starts: number; ends: number; checked: number; withStart: number; withEnd: number; findings: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const days = o.days ?? 14;
  const startAttr = o.startDateAttribute && ATTRIBUTE.test(o.startDateAttribute) ? o.startDateAttribute : 'startDate';
  const endAttr = o.endDateAttribute && ATTRIBUTE.test(o.endDateAttribute) ? o.endDateAttribute : 'endDate';
  const notes: string[] = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const base = (o.query ?? '').trim();
  const rows: UpcomingPerson[] = [];
  let checked = 0;
  let withStart = 0;
  let withEnd = 0;
  o.onProgress?.('Reading identities and their dates...');
  for await (const d of pageSearch(t, ['identities'], base && base !== '*' ? base : '*', { includeNested: false, fields: ['id', 'name', 'displayName', 'email', 'inactive', 'manager', 'identityProfile', 'accountCount', 'accessCount', 'attributes.cloudLifecycleState', `attributes.${startAttr}`, `attributes.${endAttr}`] })) {
    checked++;
    if (checked % 5000 === 0) o.onProgress?.(`Reading identities and their dates... ${checked.toLocaleString('en-US')}`);
    const attrs = obj(d['attributes']);
    const start = parseLoginDate(attrs[startAttr]);
    const end = parseLoginDate(attrs[endAttr]);
    if (start) withStart++;
    if (end) withEnd++;
    const mk = (kind: 'Starts' | 'Ends', when: Date): UpcomingPerson | undefined => {
      const inDays = Math.round((Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()) - today) / DAY);
      if (inDays < 0 || inDays > days) return undefined;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      return { kind, date: when.toISOString().slice(0, 10), inDays, person: String(d['displayName'] ?? d['name'] ?? d['id']), email: str(d['email']), manager: str(obj(d['manager'])['displayName']) ?? str(obj(d['manager'])['name']), profile: String(obj(d['identityProfile'])['name'] ?? ''), lifecycle: String(attrs['cloudLifecycleState'] ?? ''), stateNow: '', accounts: num(d['accountCount']), access: num(d['accessCount']), findings: [] };
    };
    const s = start ? mk('Starts', start) : undefined;
    // Someone already inactive has left; their end date is history.
    const e = end && d['inactive'] !== true ? mk('Ends', end) : undefined;
    if (s) rows.push(s);
    if (e) rows.push(e);
  }
  let states: LifecycleRow[] = [];
  try {
    states = (await lifecycleSettings(t, { onProgress: o.onProgress })).rows;
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot read identity profiles (needs idn:identity-profile:read and idn:identity-profile-lifecycle-state:read), so what the lifecycle states do is not shown.' : `Lifecycle states could not be read: ${(e as Error).message}`);
  }
  const byProfile = new Map<string, LifecycleRow[]>();
  for (const r of states) byProfile.set(r.profile, [...(byProfile.get(r.profile) ?? []), r]);
  for (const r of rows) {
    const mine = byProfile.get(r.profile) ?? [];
    const cur = mine.find((x) => x.state.toLowerCase() === r.lifecycle.toLowerCase() || x.state.replace(/\s+/g, '').toLowerCase() === r.lifecycle.replace(/\s+/g, '').toLowerCase());
    r.stateNow = states.length ? describe(cur) : '';
    if (!states.length) continue;
    if (!r.manager) r.findings.push('No manager: approvals and notices have nowhere to go');
    if (r.kind === 'Ends') {
      const leavers = mine.filter((x) => x.kind === 'leaver');
      if (!leavers.length) r.findings.push('The identity profile has no leaver state');
      else if (leavers.every((x) => x.findings.length)) r.findings.push(`Leaver state${leavers.length === 1 ? '' : 's'} with a gap: ${leavers.map((x) => `${x.state} (${x.findings.join(', ')})`).join('; ')}`);
    } else {
      if (r.accounts !== null && r.accounts <= 1) r.findings.push('No account yet besides the HR record');
      if (cur && !cur.enabled) r.findings.push('Their present lifecycle state is switched off');
    }
  }
  rows.sort((a, b) => a.inDays - b.inDays || a.kind.localeCompare(b.kind) || a.person.localeCompare(b.person));
  const perDay: { day: string; starts: number; ends: number }[] = [];
  for (let i = 0; i <= days; i++) {
    const day = new Date(today + i * DAY).toISOString().slice(0, 10);
    perDay.push({ day, starts: rows.filter((r) => r.kind === 'Starts' && r.date === day).length, ends: rows.filter((r) => r.kind === 'Ends' && r.date === day).length });
  }
  if (checked && !withStart) notes.push(`No identity has a date in the attribute "${startAttr}", so no starters are shown. Name the attribute that holds the start date.`);
  if (checked && !withEnd) notes.push(`No identity has a date in the attribute "${endAttr}", so no leavers are shown. Name the attribute that holds the end date.`);
  notes.push('ISC works out each identity’s lifecycle state from the identity profile’s own mapping when it processes the identity; this page does not predict that. It shows who has a date coming up, the state they are in now, and what the states of their profile are set to do.');
  const profilesUsed = new Set(rows.map((r) => r.profile));
  return { days, startAttribute: startAttr, endAttribute: endAttr, rows: rows.slice(0, 20_000), perDay, states: states.filter((s) => profilesUsed.has(s.profile)), totals: { starts: rows.filter((r) => r.kind === 'Starts').length, ends: rows.filter((r) => r.kind === 'Ends').length, checked, withStart, withEnd, findings: rows.filter((r) => r.findings.length).length }, notes };
}

// ------------------------------------------------------------ stuck requests

export interface StuckRequest {
  submitted: string;
  hours: number;
  access: string;
  type: string;
  requestedFor: string;
  requestedBy: string;
  state: string;
  phase: string;
  phaseHours: number | null;
  waitingOn: string;
  reason: string;
  errors: string;
}

const PHASE: Record<string, string> = { APPROVAL_PHASE: 'Approval', PROVISIONING_PHASE: 'Provisioning', SOD_PHASE: 'SOD check' };

/**
 * Access requests still running after `hours`, with the phase each is in and what it waits on,
 * and the sources where ISC keeps sending the same change again: a churning source delays
 * everything queued behind it.
 */
export async function stuckRequests(t: Transport, o: { now?: Date; hours?: number; onProgress?: (m: string) => void } = {}): Promise<{ hours: number; rows: StuckRequest[]; byPhase: { phase: string; requests: number; oldestHours: number }[]; churn: { source: string; changes: number; people: number; example: string }[]; totals: { running: number; stuck: number; approval: number; provisioning: number; churningSources: number }; notes: string[] }> {
  const now = o.now ?? new Date();
  const hours = o.hours ?? 24;
  const notes: string[] = [];
  const rows: StuckRequest[] = [];
  let running = 0;
  o.onProgress?.('Reading requests that are still running...');
  for await (const r of pageList(t, '/access-request-status/v1', { 'request-state': 'EXECUTING', sorters: 'created' }, { max: 100_000 })) {
    const state = String(r['state'] ?? '');
    if (state && !/EXECUTING|PENDING/i.test(state)) continue;
    running++;
    if (running % 5000 === 0) o.onProgress?.(`Reading requests that are still running... ${running.toLocaleString('en-US')}`);
    const created = Date.parse(String(r['created'] ?? ''));
    if (!Number.isFinite(created) || now.getTime() - created < hours * HOUR) continue;
    const phases = arr(r['accessRequestPhases']).map(obj);
    const open = phases.find((p) => /EXECUTING|PENDING/i.test(String(p['state'] ?? '')) && !p['finished']) ?? phases[phases.length - 1];
    const phaseName = open ? PHASE[String(open['name'] ?? '')] ?? String(open['name'] ?? '') : '';
    const started = open ? Date.parse(String(open['started'] ?? '')) : NaN;
    const pending = arr(r['approvalDetails']).map(obj).filter((a) => /PENDING/i.test(String(a['status'] ?? '')));
    const waitingOn = pending.map((a) => str(obj(a['currentOwner'])['name'])).filter(Boolean).join(', ');
    const errors = arr(r['errorMessages']).flatMap((m) => (Array.isArray(m) ? m : [m])).map((m) => String(obj(m)['text'] ?? '')).filter(Boolean).join(' | ');
    const reason = errors ? 'ISC recorded an error' : phaseName === 'Approval' ? (waitingOn ? 'Waiting for an approver' : 'In approval, no approver named') : phaseName === 'Provisioning' ? 'Approved; waiting for the change to be made on the application' : phaseName ? `In the ${phaseName} phase` : 'ISC names no phase';
    rows.push({ submitted: new Date(created).toISOString(), hours: Math.round((now.getTime() - created) / HOUR), access: String(r['name'] ?? ''), type: String(r['type'] ?? ''), requestedFor: String(obj(r['requestedFor'])['name'] ?? ''), requestedBy: String(obj(r['requester'])['name'] ?? ''), state, phase: phaseName || '(none)', phaseHours: Number.isFinite(started) ? Math.round((now.getTime() - started) / HOUR) : null, waitingOn, reason, errors: errors.slice(0, 600) });
  }
  rows.sort((a, b) => b.hours - a.hours);
  const phaseMap = new Map<string, { requests: number; oldestHours: number }>();
  for (const r of rows) {
    const g = phaseMap.get(r.phase) ?? { requests: 0, oldestHours: 0 };
    g.requests++;
    g.oldestHours = Math.max(g.oldestHours, r.hours);
    phaseMap.set(r.phase, g);
  }
  // Sources ISC keeps re-sending the same change to in the last two days.
  let churn: { source: string; changes: number; people: number; example: string }[] = [];
  try {
    const loops = await provisioningLoops(t, { now, days: 2, onProgress: o.onProgress });
    const by = new Map<string, { changes: number; people: Set<string>; example: string }>();
    for (const l of loops.rows) {
      const g = by.get(l.source) ?? { changes: 0, people: new Set<string>(), example: l.change };
      g.changes += l.times;
      g.people.add(l.person);
      by.set(l.source, g);
    }
    churn = [...by.entries()].map(([source, g]) => ({ source, changes: g.changes, people: g.people.size, example: g.example })).sort((a, b) => b.changes - a.changes);
  } catch (e) {
    notes.push((e as { status?: number }).status === 403 ? 'This sign-in cannot search account activities, so churning sources are not shown.' : `Repeated provisioning could not be read: ${(e as Error).message}`);
  }
  const provisioning = rows.filter((r) => r.phase === 'Provisioning').length;
  if (provisioning && churn.length) notes.push(`${provisioning} request${provisioning === 1 ? ' is' : 's are'} waiting in provisioning while ISC keeps re-sending the same change on ${churn.length} source${churn.length === 1 ? '' : 's'}. Repeated provisioning fills the queue the requests wait in; fix the churning source first (see Warnings > Provisioning loops).`);
  notes.push('A request “waiting for an approver” is with a person; one “waiting for the change to be made” is with ISC or the application. ISC shows a request as pending until its last phase ends, even after it was approved.');
  return { hours, rows: rows.slice(0, 20_000), byPhase: [...phaseMap.entries()].map(([phase, g]) => ({ phase, ...g })).sort((a, b) => b.requests - a.requests), churn, totals: { running, stuck: rows.length, approval: rows.filter((r) => r.phase === 'Approval').length, provisioning, churningSources: churn.length }, notes };
}
