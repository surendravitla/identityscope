/**
 * Routes of the Investigate, Audit, Changes and Tenant pages added with the six-section layout.
 * Every route only reads from ISC (through the read-only transport) or from this computer.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { entitlementMap, findEntitlements, identityMap, sourceMap } from '../core/access-map.js';
import { addFlagged, nonHumanIdentities, nonHumanTable, unclassifiedAccounts, unclassifiedTable, type Unclassified } from '../core/non-human.js';
import { auditSample, campaignPreview, goLiveChecklist, POPULATIONS, sampleTable, type Population } from '../core/auditkit.js';
import { collectArchitecture, type Architecture } from '../core/architecture.js';
import { checkRule, explain, reviewSource, RULE_STARTERS, trySearch, workflowLibrary } from '../core/devkit.js';
import { DEPRECATED_AS_OF, deprecatedStatus, scanWorkflows, type ApiFinding } from '../core/deprecated.js';
import { deprecatedSeen, limitedSeen, sunsetSeen } from '../core/http-transport.js';
import { incidentPack, leaverProof, whatBreaks, whyInRole } from '../core/investigate.js';
import { MEMBER_COLUMNS, memberCells, membersOf } from '../core/members.js';
import { ownershipOverview, type OwnershipOverview } from '../core/ownership.js';
import { tableResult } from '../core/roles.js';
import { ownerStatement, statementTable } from '../core/statements.js';
import type { Transport } from '../core/transport.js';
import type { Cell, ReportResult } from '../core/types.js';
import { scanFolder } from './api-scan.js';
import { architectureDocx } from './doc-docx.js';
import { architecturePdf } from './doc-pdf.js';
import { cleanNonHumanSettings, readNonHumanSettings, saveNonHumanSettings, sourceCountHistory } from './page-store.js';
import { accountsBehind } from '../core/accounts-behind.js';

export interface ExtraCtx {
  route: string;
  url: URL;
  req: IncomingMessage;
  res: ServerResponse;
  need(): Transport;
  background(label: string, work: (progress: (m: string) => void) => Promise<{ table: ReportResult; extra: unknown }>): string;
  send(status: number, data: unknown): void;
  readJson(): Promise<Record<string, unknown>>;
  now(): Date;
  tenantKey: string;
  tenantLabel: string;
  /** Folder of this program's own files on this computer. */
  home: string;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const text = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const whole = (v: unknown, min: number, max: number, dflt: number) => Math.min(max, Math.max(min, Math.round(Number(v)) || dflt));

/** The last ownership read and architecture read, kept in memory for the pages that build on them. */
const lastOwnership = new Map<string, OwnershipOverview>();
const lastArchitecture = new Map<string, Architecture>();

/** Notes a person writes about a chapter of the architecture document. Kept on this computer, per tenant. */
function readNotes(home: string): Record<string, Record<string, string>> {
  try {
    const f = join(home, 'architecture-notes.json');
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, Record<string, string>>) : {};
  } catch {
    return {};
  }
}

export async function extraRoutes(c: ExtraCtx): Promise<boolean> {
  const { route } = c;
  if (!route.includes(' /api/x/')) return false;

  if (route === 'GET /api/x/meta') {
    c.send(200, { populations: POPULATIONS, deprecatedAsOf: DEPRECATED_AS_OF, deprecatedSeen: [...deprecatedSeen].sort(), sunsetSeen: Object.fromEntries(sunsetSeen), limitedSeen: Object.fromEntries(limitedSeen) });
    return true;
  }

  if (route === 'POST /api/x/map/run') {
    const t = c.need();
    const b = await c.readJson();
    const start = b['start'] === 'entitlement' ? 'entitlement' : b['start'] === 'source' ? 'source' : 'identity';
    const id = text(b['id']);
    if (!ID.test(id)) return c.send(400, { error: 'Pick where the map starts.' }), true;
    const job = c.background('Access map', async (progress) => {
      const o = start === 'identity' ? await identityMap(t, id, progress) : start === 'entitlement' ? await entitlementMap(t, id, progress, text(b['name']) || undefined) : await sourceMap(t, id, progress);
      const label = new Map(o.nodes.map((n) => [n.id, n]));
      const rows = o.edges.map(([a, z]) => [label.get(a)?.label ?? a, label.get(a)?.sub ?? null, label.get(z)?.label ?? z, label.get(z)?.sub ?? null, label.get(z)?.privileged ? 'privileged' : null] as Cell[]);
      return { extra: o, table: tableResult(`Access map: ${o.title}`, ['From', 'Kind', 'To', 'Kind or source', 'Note'], rows, Date.now(), [...o.facts, ...o.notes]) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'GET /api/x/find-entitlements') {
    c.send(200, { entitlements: await findEntitlements(c.need(), c.url.searchParams.get('q') ?? '') });
    return true;
  }
  if (route === 'GET /api/x/nonhuman/settings') {
    c.send(200, readNonHumanSettings(c.home, c.tenantKey));
    return true;
  }
  if (route === 'PUT /api/x/nonhuman/settings') {
    saveNonHumanSettings(c.home, c.tenantKey, cleanNonHumanSettings(await c.readJson()));
    c.send(200, { saved: true });
    return true;
  }
  if (route === 'POST /api/x/nonhuman/run') {
    const t = c.need();
    const b = await c.readJson();
    const sourceIds = (Array.isArray(b['sourceIds']) ? b['sourceIds'] : []).map(String).filter((x) => /^[A-Za-z0-9-]+$/.test(x)).slice(0, 25);
    const set = cleanNonHumanSettings(b);
    const job = c.background('Non-human identities', async (progress) => {
      const o = await nonHumanIdentities(t, { now: c.now(), unusedDays: set.unusedDays, onProgress: progress });
      let more: Unclassified | undefined;
      if (sourceIds.length) {
        let bySource: Map<string, string[]> | undefined;
        if (o.from === 'machine-accounts') {
          bySource = new Map();
          for (const r of o.rows) if (r.kind === 'Machine account') bySource.set(r.where.toLowerCase(), [...(bySource.get(r.where.toLowerCase()) ?? []), r.name]);
        }
        more = await unclassifiedAccounts(t, { sourceIds, words: set.words, mode: set.mode, askLimit: set.askLimit, signIn: set.signIn, unusedDays: set.unusedDays, now: c.now(), machineBySource: bySource, onProgress: progress });
        addFlagged(o, more);
        // The card counts what the list shows, so accounts found on the sources are in it too.
        o.totals.attention += more.found.filter((f) => f.attention).length;
        // Sources were chosen, so the advice to choose some no longer applies.
        o.notes = o.notes.map((x) => x.replace(' Choose sources on "All in one list" to look for service accounts on them.', ''));
      }
      const tb = nonHumanTable(o);
      if (more) for (const r of unclassifiedTable(more).rows) tb.rows.push([r[0]!, r[1]!, r[2]!, null, r[3]!, r[7] ?? null, r[4] === 'active', r[5] ?? null, [r[6], r[8]].filter(Boolean).join('; ')]);
      return {
        extra: { ...o, rows: o.rows.slice(0, 5000), more: Math.max(0, o.rows.length - 5000), unclassified: more ? { ...more, found: more.found.slice(0, 5000), moreFound: Math.max(0, more.found.length - 5000) } : undefined },
        table: tableResult('Non-human identities', tb.columns, tb.rows, Date.now(), [...o.notes, ...(more?.notes ?? [])]),
      };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'POST /api/x/accounts/run') {
    // The accounts behind one number of the accounts-per-source report.
    const t = c.need();
    const b = await c.readJson();
    const sourceId = text(b['sourceId']);
    if (!/^[A-Za-z0-9-]+$/.test(sourceId)) return c.send(400, { error: 'Pick a source.' }), true;
    const want = (v: unknown) => (v === true || v === false ? v : undefined);
    const uncorrelated = want(b['uncorrelated']);
    const disabled = want(b['disabled']);
    const job = c.background('Listing accounts', async (progress) => {
      const o = await accountsBehind(t, { sourceId, uncorrelated, disabled, onProgress: progress });
      const rows = o.rows.map((r) => [r.account, r.nativeIdentity ?? null, r.identity ?? null, r.disabled ? 'disabled' : 'active', r.uncorrelated ? 'no' : 'yes', r.hasAccess, r.created ?? null] as Cell[]);
      return { extra: { ...o, rows: o.rows.slice(0, 2000), more: Math.max(0, o.rows.length - 2000) }, table: tableResult(`${o.source}: ${o.what}`, ['Account', 'Native identity', 'Identity', 'State', 'Linked to an identity', 'Has entitlements', 'First seen'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'POST /api/x/members/run') {
    // The identities behind a number of the member count reports.
    const t = c.need();
    const b = await c.readJson();
    const name = text(b['name']).slice(0, 300);
    const kind = b['kind'] === 'ACCESS_PROFILE' ? 'ACCESS_PROFILE' : 'ROLE';
    if (!name) return c.send(400, { error: 'Pick a role or an access profile.' }), true;
    const job = c.background('Listing members', async (progress) => {
      const o = await membersOf(t, { kind, name, source: text(b['source']) || undefined, onProgress: progress });
      return { extra: { ...o, rows: o.rows.slice(0, 2000), total: o.rows.length, more: Math.max(0, o.rows.length - 2000) }, table: tableResult(`Members of ${o.name}`, MEMBER_COLUMNS, memberCells(o) as Cell[][], Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'GET /api/x/source-counts') {
    const days = Math.max(1, Math.min(Number(c.url.searchParams.get('days')) || 60, 400));
    c.send(200, { days, points: sourceCountHistory(c.home, c.tenantKey, days, c.now()) });
    return true;
  }

  if (route === 'POST /api/x/why-role/run') {
    const t = c.need();
    const b = await c.readJson();
    const roleId = text(b['roleId']);
    const identityId = text(b['identityId']);
    if (!ID.test(roleId) || !ID.test(identityId)) return c.send(400, { error: 'Pick a role and an identity.' }), true;
    const job = c.background('Why in a role', async (progress) => {
      const o = await whyInRole(t, roleId, identityId, progress);
      const rows = o.lines.map((l) => [`${'    '.repeat(l.depth)}${l.text}`, l.group ? null : l.actual ?? null, l.met ? 'Met' : 'Not met'] as Cell[]);
      return { extra: o, table: tableResult(`${o.identity.name} and the role ${o.role.name}`, ['Rule', 'The identity has', 'Result'], rows, Date.now(), [o.verdict, ...o.notes]) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/what-breaks/run') {
    const t = c.need();
    const b = await c.readJson();
    const kind = b['kind'] === 'accessProfile' ? 'accessProfile' : 'role';
    const id = text(b['id']);
    if (!ID.test(id)) return c.send(400, { error: 'Pick a role or an access profile.' }), true;
    const job = c.background('What depends on it', async (progress) => {
      const o = await whatBreaks(t, kind, id, progress);
      const rows = o.dependencies.map((d) => [d.what, d.count, d.detail, d.items.join('; ') || null] as Cell[]);
      return { extra: o, table: tableResult(`What depends on ${o.name}`, ['What', 'How many', 'In words', 'Which'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }

  const idm = /^POST \/api\/x\/(incident|leaver-proof)\/run$/.exec(route);
  if (idm) {
    const t = c.need();
    const b = await c.readJson();
    const id = text(b['id']);
    if (!ID.test(id)) return c.send(400, { error: 'Pick an identity.' }), true;
    const job = c.background(idm[1] === 'incident' ? 'Incident pack' : 'Leaver proof', async (progress) => {
      progress('Reading accounts, access, events and requests...');
      const o = idm[1] === 'incident' ? await incidentPack(t, id, c.now()) : await leaverProof(t, id, c.now());
      const { person: _person, ...rest } = o;
      return { extra: { ...rest, name: o.person.name }, table: tableResult(o.title, o.columns, o.rows, Date.now(), [...(o.verdict ? [o.verdict.text] : []), ...o.notes]) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/sample/run') {
    const t = c.need();
    const b = await c.readJson();
    const population = text(b['population']) as Population;
    if (!POPULATIONS.some((p) => p.id === population)) return c.send(400, { error: 'Pick what to sample.' }), true;
    const days = whole(b['days'], 1, 730, 90);
    const size = whole(b['size'], 1, 500, 25);
    const seed = whole(b['seed'], 1, 999_999, Math.floor(Math.random() * 899_999) + 100_000);
    const job = c.background('Audit sample', async (progress) => {
      const o = await auditSample(t, { population, days, size, seed, now: c.now(), onProgress: progress });
      const tb = sampleTable(o);
      return { extra: o, table: tableResult(`Sample ${o.seed}: ${o.label}, last ${o.days} days`, tb.columns, tb.rows, Date.now(), [`${o.rows.length} of ${o.populationSize} sampled. ${o.test}`, ...o.notes]) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/campaign/run') {
    const t = c.need();
    const b = await c.readJson();
    const sourceId = text(b['sourceId']);
    if (sourceId && !ID.test(sourceId)) return c.send(400, { error: 'Pick a source.' }), true;
    const job = c.background('Campaign preview', async (progress) => {
      const o = await campaignPreview(t, { sourceId: sourceId || undefined, sourceName: text(b['sourceName']) || undefined, query: text(b['query'], 1000) || undefined, onProgress: progress });
      const rows = o.reviewers.map((r) => [r.name, r.status, r.identities, r.items] as Cell[]);
      return { extra: o, table: tableResult(`Campaign preview: ${o.scope}`, ['Reviewer', 'Reviewer status', 'Identities to review', 'Access items to review'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/golive/run') {
    const t = c.need();
    const job = c.background('Go-live checklist', async (progress) => {
      const o = await goLiveChecklist(t, { now: c.now(), onProgress: progress });
      const rows = o.items.map((i) => [i.area, i.label, i.ok === null ? 'Not read' : i.ok ? 'OK' : 'Look', i.detail, i.examples.join('; ') || null] as Cell[]);
      return { extra: o, table: tableResult(`Go-live checklist: ${c.tenantLabel}`, ['Area', 'Check', 'Result', 'Detail', 'Examples'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/apis/run') {
    const t = c.need();
    const b = await c.readJson();
    const folder = text(b['folder'], 1000);
    const job = c.background('Deprecated API check', async (progress) => {
      const notes: string[] = [`The list of deprecated APIs is from SailPoint's specification of ${DEPRECATED_AS_OF}. A newer IdentityScope carries a newer list.`];
      const findings: ApiFinding[] = [];
      const wf = await scanWorkflows(t, progress);
      findings.push(...wf.findings);
      let files: { files: number; skipped: number } | null = null;
      if (folder) {
        progress('Reading files...');
        const r = scanFolder(folder, progress);
        findings.push(...r.findings);
        files = { files: r.files, skipped: r.skipped };
        if (r.skipped) notes.push(`${r.skipped} files over 2 MB were not read.`);
      }
      for (const s of deprecatedSeen) {
        const [method, path] = s.split(' ');
        findings.push({ where: 'IdentityScope itself', kind: 'IdentityScope', path: path!, method, status: 'deprecated', note: sunsetSeen.has(s) ? `ISC marks this call as deprecated; it ends ${sunsetSeen.get(s)}` : 'ISC marks this call as deprecated' });
      }
      notes.push('This finds API addresses written in workflow steps and in the files you point to. It cannot see calls that other programs make to the tenant.');
      const rank = { deprecated: 0, legacy: 1, current: 2 };
      findings.sort((a, b) => rank[a.status] - rank[b.status] || a.where.localeCompare(b.where));
      const rows = findings.map((f) => [f.kind, f.where, f.method ?? null, f.path, f.status === 'current' ? 'Current' : f.status === 'legacy' ? 'Legacy' : 'Deprecated', f.note] as Cell[]);
      return { extra: { findings: findings.slice(0, 5000), more: Math.max(0, findings.length - 5000), workflows: wf.workflows, withCalls: wf.withCalls, files, asOf: DEPRECATED_AS_OF, notes }, table: tableResult('ISC API calls and whether they are deprecated', ['Found in', 'Name', 'Method', 'API', 'Status', 'Note'], rows, Date.now(), notes) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'GET /api/x/apis/check') {
    const path = c.url.searchParams.get('path') ?? '';
    c.send(200, deprecatedStatus(path.replace(/^https?:\/\/[^/]+/, ''), c.url.searchParams.get('method') ?? undefined));
    return true;
  }

  if (route === 'POST /api/x/statements/run') {
    const t = c.need();
    const job = c.background('Owners', async (progress) => {
      const o = await ownershipOverview(t, progress);
      lastOwnership.set(c.tenantKey, o);
      const rows = o.owners.map((w) => [w.name, w.email ?? null, w.status, w.total] as Cell[]);
      return { extra: { owners: o.owners, notes: o.notes }, table: tableResult('Owners', ['Owner', 'Email', 'Status', 'Objects owned'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'POST /api/x/statements/one/run') {
    const t = c.need();
    const b = await c.readJson();
    const ownerId = text(b['ownerId']);
    const overview = lastOwnership.get(c.tenantKey);
    if (!overview) return c.send(409, { error: 'Read the owners first.' }), true;
    const job = c.background('Owner statement', async (progress) => {
      const o = await ownerStatement(t, overview, ownerId, { onProgress: progress });
      const tb = statementTable(o);
      return { extra: o, table: tableResult(`Owner statement: ${o.owner.name}, ${c.now().toISOString().slice(0, 10)}`, tb.columns, tb.rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'POST /api/x/signoff/run') {
    const b = await c.readJson();
    const rows = (Array.isArray(b['rows']) ? (b['rows'] as unknown[]) : []).slice(0, 20_000).map((r) => {
      const x = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      return [text(x['kind'], 80), text(x['name'], 300), text(x['difference'], 80), x['reviewed'] === true ? 'Reviewed' : 'Not reviewed', text(x['note'], 500) || null] as Cell[];
    });
    const title = `Sign-off sheet: ${text(b['from'], 120) || 'tenant A'} to ${text(b['to'], 120) || 'tenant B'}, ${c.now().toISOString().slice(0, 10)}`;
    const open = rows.filter((r) => r[3] !== 'Reviewed').length;
    const job = c.background('Sign-off sheet', async () => ({ extra: { rows: rows.length, open }, table: tableResult(title, ['Kind', 'Name', 'Difference', 'Reviewed', 'Note'], rows, Date.now(), [`${rows.length - open} of ${rows.length} differences reviewed.`, 'Reviewed by: ____________________    Date: ____________    Approved by: ____________________']) }));
    return c.send(200, { job }), true;
  }

  // ----- Developer toolkit -----
  if (route === 'POST /api/x/dev/explain') {
    const b = await c.readJson();
    try {
      c.send(200, explain(typeof b['text'] === 'string' ? b['text'].slice(0, 400_000) : ''));
    } catch (e) {
      c.send(400, { error: (e as Error).message });
    }
    return true;
  }
  if (route === 'GET /api/x/dev/rules') {
    c.send(200, { rules: RULE_STARTERS });
    return true;
  }
  if (route === 'POST /api/x/dev/rule-check') {
    const b = await c.readJson();
    c.send(200, { findings: checkRule(typeof b['code'] === 'string' ? b['code'].slice(0, 400_000) : '', text(b['type'], 80) || undefined) });
    return true;
  }
  if (route === 'GET /api/x/dev/library') {
    c.send(200, await workflowLibrary(c.need()));
    return true;
  }
  if (route === 'POST /api/x/dev/search') {
    const b = await c.readJson();
    try {
      c.send(200, await trySearch(c.need(), text(b['index'], 40), text(b['query'], 2000)));
    } catch (e) {
      c.send(400, { error: (e as Error).message.split('\n')[0] });
    }
    return true;
  }
  if (route === 'POST /api/x/dev/source-review/run') {
    const t = c.need();
    const b = await c.readJson();
    const id = text(b['sourceId']);
    if (!ID.test(id)) return c.send(400, { error: 'Pick a source.' }), true;
    const job = c.background('Connector setup review', async (progress) => {
      const o = await reviewSource(t, id, progress);
      const rows = [...o.findings.map((f) => ['Finding', f.level, f.text] as Cell[]), ...o.facts.map(([k, v]) => ['Fact', k, v] as Cell[]), ...o.operations.map((op) => ['Operation', op.type, `${op.method} ${op.url}; root path ${op.rootPath || 'none'}; ${op.mapped} mapped; paging ${op.paging ? 'yes' : 'no'}`] as Cell[])];
      return { extra: o, table: tableResult(`Connector setup review: ${o.source.name}`, ['Kind', 'Level or name', 'Detail'], rows, Date.now(), o.notes) };
    });
    return c.send(200, { job }), true;
  }

  if (route === 'GET /api/x/docs/notes') {
    c.send(200, { notes: readNotes(c.home)[c.tenantKey] ?? {} });
    return true;
  }
  if (route === 'POST /api/x/docs/notes') {
    const b = await c.readJson();
    const chapter = text(b['chapter'], 200);
    const note = typeof b['text'] === 'string' ? b['text'].slice(0, 4000) : '';
    if (!chapter) return c.send(400, { error: 'Which chapter?' }), true;
    const all = readNotes(c.home);
    const mine = (all[c.tenantKey] ??= {});
    if (note.trim()) mine[chapter] = note;
    else delete mine[chapter];
    mkdirSync(c.home, { recursive: true });
    writeFileSync(join(c.home, 'architecture-notes.json'), JSON.stringify(all, null, 2), { mode: 0o600 });
    const doc = lastArchitecture.get(c.tenantKey)?.chapters.find((ch) => ch.title === chapter);
    if (doc) doc.note = note.trim() ? note : undefined;
    c.send(200, { saved: true });
    return true;
  }
  if (route === 'POST /api/x/docs/run') {
    const t = c.need();
    const job = c.background('Architecture document', async (progress) => {
      const a = await collectArchitecture(t, { tenant: c.tenantLabel, now: c.now(), onProgress: progress, chapterNotes: readNotes(c.home)[c.tenantKey] ?? {} });
      lastArchitecture.set(c.tenantKey, a);
      const rows = a.chapters.flatMap((ch) => ch.sections.map((s) => [ch.title, s.title, s.summary] as Cell[]));
      return { extra: { title: a.title, generated: a.generated, summary: a.summary, chapters: a.chapters.map((ch) => ({ title: ch.title, lead: ch.lead, flow: ch.flow, flows: ch.flows, facts: ch.facts, technical: ch.technical === true, note: ch.note ?? '', sections: ch.sections.slice(0, 12).map((s) => ({ title: s.title, summary: s.summary, rows: s.table ? s.table.rows.length : 0 })), more: Math.max(0, ch.sections.length - 12) })), notes: a.notes }, table: tableResult(a.title, ['Chapter', 'Section', 'Summary'], rows, Date.now(), a.notes) };
    });
    return c.send(200, { job }), true;
  }
  if (route === 'GET /api/x/docs/download') {
    const a = lastArchitecture.get(c.tenantKey);
    if (!a) return c.send(409, { error: 'Create the document first.' }), true;
    const format = c.url.searchParams.get('format') === 'docx' ? 'docx' : 'pdf';
    const audience = c.url.searchParams.get('audience') === 'leadership' ? 'leadership' : 'full';
    const body = format === 'docx' ? architectureDocx(a, audience) : architecturePdf(a, audience);
    const name = `${a.tenant.replace(/[^A-Za-z0-9._-]+/g, '-')}-architecture-${audience === 'leadership' ? 'summary' : 'full'}-${a.generated.slice(0, 10)}.${format}`;
    c.res.writeHead(200, {
      'content-type': format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`,
      'content-length': String(body.length),
      'cache-control': 'no-store',
    });
    c.res.end(body);
    return true;
  }
  return false;
}
