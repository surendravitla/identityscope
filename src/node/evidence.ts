/**
 * Audit evidence pack: one zip with the reports auditors ask for every year
 * (access per application, leavers, privileged access, certifications,
 * requests, separation of duties), a README and SHA-256 fingerprints, so an
 * auditor can check that no file was changed after it was produced.
 * Read-only on the tenant.
 */
import { createHash } from 'node:crypto';
import { runReport } from '../core/engine.js';
import { sodOverview, type SodRule } from '../core/insights.js';
import { provisioningSpeed, reviewCoverage } from '../core/audit-readiness.js';
import { stateOf, type AcceptedException } from './exceptions.js';
import { toXlsx } from '../core/output/xlsx.js';
import { zip } from '../core/output/zip.js';
import { tableResult } from '../core/roles.js';
import { pageList, type Transport } from '../core/transport.js';
import type { Cell, ReportDefinition, ReportResult } from '../core/types.js';

export interface EvidenceSection {
  id: string;
  label: string;
  description: string;
  report?: string;
  params?: (ctx: { days: number; sourceIds: string[] }) => Record<string, unknown>;
}

export const EVIDENCE_SECTIONS: EvidenceSection[] = [
  { id: 'access-by-application', label: 'Who has an account on each application', description: 'Every account on every source with the identity behind it.', report: 'application-accounts', params: (c) => ({ sources: c.sourceIds }) },
  { id: 'leavers-active', label: 'Leavers with enabled accounts', description: 'Identities who left but still have enabled accounts (should be empty).', report: 'terminated-users-with-active-accounts' },
  { id: 'recent-leavers', label: 'Leavers in the period and their remaining access', description: 'Shows that leavers were processed.', report: 'recent-leavers', params: (c) => ({ days: c.days }) },
  { id: 'privileged', label: 'Identities with privileged access', description: 'Everyone holding privileged access.', report: 'privileged-access' },
  { id: 'orphans', label: 'Uncorrelated accounts (not linked to an identity)', description: 'Orphan and service accounts.', report: 'uncorrelated-accounts' },
  { id: 'cert-progress', label: 'Certification campaigns', description: 'Campaigns with their status and progress.', report: 'campaign-progress', params: () => ({ statuses: ['ACTIVE', 'STAGED', 'COMPLETED'] }) },
  { id: 'cert-decisions', label: 'Certification decisions', description: 'Every decision of completed campaigns, with reviewer and comment.', report: 'certification-decisions' },
  { id: 'requests', label: 'Access requests in the period', description: 'Who requested what, for whom, and the outcome.', report: 'recent-access-requests', params: (c) => ({ days: c.days }) },
  { id: 'sod', label: 'Separation of duties violations', description: 'Identities holding both sides of a rule you defined.' },
  { id: 'coverage', label: 'Certification coverage', description: 'Sources and privileged entitlements reviewed in the last 12 months, and those no campaign reviewed.' },
  { id: 'exceptions', label: 'Accepted exceptions', description: 'Known findings someone accepted, with reason, who accepted them and until when (in force, expired or ended).' },
  { id: 'removals', label: 'Access removal times', description: 'Account disables and deletes in the period that took more than 24 hours or are not done.' },
];

export interface EvidenceFile {
  name: string;
  section: string;
  rows: number | null;
  sha256: string;
  error?: string;
}

export interface EvidencePack {
  zip: Uint8Array;
  fileName: string;
  files: EvidenceFile[];
  generated: string;
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const enc = new TextEncoder();

export async function buildEvidencePack(o: {
  transport: Transport;
  tenant: string;
  loadReport: (id: string) => ReportDefinition;
  sections: string[];
  days: number;
  sodRules: SodRule[];
  /** This tenant's accepted exceptions, for the risk-acceptance register. */
  exceptions?: AcceptedException[];
  version: string;
  generatedBy?: string;
  now?: Date;
  onProgress?: (m: string) => void;
}): Promise<EvidencePack> {
  const now = o.now ?? new Date();
  const chosen = EVIDENCE_SECTIONS.filter((s) => o.sections.includes(s.id));
  if (!chosen.length) throw Object.assign(new Error('Choose at least one part of the pack.'), { status: 400 });
  let sourceIds: string[] = [];
  if (chosen.some((s) => s.id === 'access-by-application')) {
    for await (const s of pageList(o.transport, '/sources/v1', {})) sourceIds.push(String(s['id']));
    sourceIds = sourceIds.slice(0, 500);
  }
  const entries: { name: string; data: Uint8Array }[] = [];
  const files: EvidenceFile[] = [];
  let n = 0;
  for (const s of chosen) {
    n++;
    const name = `${String(n).padStart(2, '0')}-${s.id}.xlsx`;
    o.onProgress?.(`${n}/${chosen.length}: ${s.label}...`);
    try {
      let result: ReportResult;
      const step = (m: string) => o.onProgress?.(`${n}/${chosen.length}: ${s.label}: ${m}`);
      if (s.id === 'exceptions') {
        const list = o.exceptions ?? [];
        result = tableResult('Accepted exceptions', ['Check', 'Item', 'Reason', 'Accepted by', 'Accepted on', 'Until', 'State', 'Ended on', 'Ended by'], list.map((e) => [e.checkLabel, e.key, e.reason, e.acceptedBy, e.created.slice(0, 10), e.until, stateOf(e, now), e.ended ? e.ended.slice(0, 10) : null, e.endedBy ?? null] as Cell[]), now.getTime(), list.length ? [] : ['No exceptions were accepted for this tenant.']);
      } else if (s.id === 'coverage') {
        const c = await reviewCoverage(o.transport, { now, months: 12, onProgress: step });
        const rows: Cell[][] = [
          ...c.notReviewedSources.map((x) => ['Source not reviewed', x, null, null] as Cell[]),
          ...c.privileged.notReviewed.map((x) => ['Privileged entitlement not reviewed', x.name, x.source ?? null, null] as Cell[]),
          ...c.sources.map((x) => ['Source reviewed', x.source, String(x.reviewedItems), x.lastReviewed ? x.lastReviewed.slice(0, 10) : null] as Cell[]),
        ];
        result = tableResult('Certification coverage (last 12 months)', ['Finding', 'Name', 'Source / items reviewed', 'Latest review'], rows, now.getTime(), c.notes);
      } else if (s.id === 'removals') {
        const p = await provisioningSpeed(o.transport, { now, days: o.days, onProgress: step });
        result = tableResult(`Access removals over 24 hours (last ${o.days} days)`, ['Identity', 'Source', 'Change', 'Started (UTC)', 'State', 'Hours', 'Status'], p.slow.map((x) => [x.person, x.source, x.op, x.started.slice(0, 16).replace('T', ' '), x.state, x.hours, x.status ?? null] as Cell[]), now.getTime(), [`${p.totals.removals} removals in the period; ${p.totals.slowRemovals} took over 24 hours; ${p.totals.openRemovals} not done after 24 hours.`, ...p.notes]);
      } else if (s.id === 'sod') {
        if (!o.sodRules.length) throw new Error('No separation of duties rules are defined yet.');
        const sod = await sodOverview(o.transport, o.sodRules);
        result = tableResult('Separation of duties violations', ['Rule', 'Identity', 'Username', 'Email', 'Lifecycle state', 'Holds (side A)', 'Holds (side B)'], sod.violations.map((v) => [v.rule, v.person, v.username ?? null, v.email ?? null, v.lifecycleState ?? null, v.heldA.join('; '), v.heldB.join('; ')] as Cell[]), now.getTime());
      } else {
        result = await runReport(o.loadReport(s.report!), { transport: o.transport, params: s.params?.({ days: o.days, sourceIds }) ?? {}, now, onProgress: (m) => o.onProgress?.(`${n}/${chosen.length}: ${s.label}: ${m}`) });
      }
      // Large parts take a few seconds to write: say so, and let the screen answer first.
      if (result.stats.rows > 20_000) {
        o.onProgress?.(`${n}/${chosen.length}: ${s.label}: writing the Excel file (${result.stats.rows.toLocaleString('en-US')} rows)...`);
        await new Promise((r) => setImmediate(r));
      }
      const data = toXlsx(result);
      entries.push({ name, data });
      files.push({ name, section: s.label, rows: result.stats.rows, sha256: sha(data) });
    } catch (e) {
      const st = (e as { status?: number }).status;
      files.push({ name: '', section: s.label, rows: null, sha256: '', error: st === 403 ? 'No permission with this sign-in or token' : (e as Error).message.split('\n')[0]! });
    }
  }
  o.onProgress?.('Packing the zip...');
  await new Promise((r) => setImmediate(r));
  const stamp = now.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const readme = [
    'Audit evidence pack',
    '===================',
    '',
    `Tenant:        ${o.tenant}`,
    `Produced:      ${stamp}`,
    o.generatedBy ? `Produced by:   ${o.generatedBy}` : undefined,
    `Period:        last ${o.days} days (where a part has a period)`,
    `Tool:          IdentityScope ${o.version} (read-only: it cannot change the tenant)`,
    '',
    'Contents',
    '--------',
    ...files.map((f) => (f.error ? `- ${f.section}: NOT INCLUDED (${f.error})` : `- ${f.name}: ${f.section} (${f.rows ?? 0} rows)`)),
    '',
    'Checking the files',
    '------------------',
    'SHA256SUMS.txt lists a SHA-256 fingerprint of every file, taken when the pack was produced.',
    'To check them:  sha256sum -c SHA256SUMS.txt   (Linux/macOS)',
    '                Get-FileHash <file> -Algorithm SHA256   (Windows PowerShell)',
    'A different fingerprint means the file was changed after it was produced.',
    '',
  ]
    .filter((l) => l !== undefined)
    .join('\r\n');
  const manifest = { tenant: o.tenant, produced: now.toISOString(), producedBy: o.generatedBy ?? null, periodDays: o.days, tool: `IdentityScope ${o.version}`, files };
  const readmeBytes = enc.encode(readme);
  const manifestBytes = enc.encode(JSON.stringify(manifest, null, 2));
  const sums = [...entries.map((e) => `${sha(e.data)}  ${e.name}`), `${sha(readmeBytes)}  README.txt`, `${sha(manifestBytes)}  manifest.json`].join('\n') + '\n';
  const all = [{ name: 'README.txt', data: readmeBytes }, { name: 'manifest.json', data: manifestBytes }, ...entries, { name: 'SHA256SUMS.txt', data: enc.encode(sums) }];
  const safe = o.tenant.replace(/[^A-Za-z0-9._-]/g, '_');
  return { zip: zip(all, now), fileName: `audit-evidence-${safe}-${now.toISOString().slice(0, 10)}.zip`, files, generated: now.toISOString() };
}
