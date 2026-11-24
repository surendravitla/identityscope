/**
 * Report packs: several report definitions in one file, to share reports
 * between teams or companies. A pack only holds definitions (what to read and
 * which columns), never report data or credentials.
 */
import { parseDefinition } from '../core/definition.js';

export const PACK_FORMAT = 'identityscope-report-pack';
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_REPORTS = 200;

export interface ReportPack {
  format: typeof PACK_FORMAT;
  version: 1;
  name?: string;
  exported: string;
  reports: { id: string; name: string; yaml: string }[];
}

export function makePack(reports: { id: string; name: string; yaml: string }[], name?: string, now: Date = new Date()): ReportPack {
  return { format: PACK_FORMAT, version: 1, name, exported: now.toISOString(), reports };
}

export interface PackEntry {
  id: string;
  name: string;
  yaml: string;
  status: 'new' | 'replaces yours' | 'built in' | 'problem';
  problems: string[];
}

/** Reads a pack and says, per report, whether it can be added. */
export function readPack(text: string, existing: { builtin: Set<string>; custom: Set<string> }): { name?: string; entries: PackEntry[] } {
  let pack: unknown;
  try {
    pack = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('This is not a report pack (not valid JSON).'), { status: 400 });
  }
  const p = pack as Partial<ReportPack>;
  if (!p || p.format !== PACK_FORMAT || !Array.isArray(p.reports)) throw Object.assign(new Error('This is not an IdentityScope report pack.'), { status: 400 });
  if (p.reports.length > MAX_REPORTS) throw Object.assign(new Error(`A pack can hold at most ${MAX_REPORTS} reports.`), { status: 400 });
  const entries = p.reports.map((r): PackEntry => {
    const yaml = typeof r?.yaml === 'string' ? r.yaml : '';
    try {
      const def = parseDefinition(yaml, 'the pack');
      if (!ID.test(def.id)) return { id: def.id, name: def.name, yaml, status: 'problem', problems: ['The report ID may only use lowercase letters, digits and dashes.'] };
      const status = existing.builtin.has(def.id) ? 'built in' : existing.custom.has(def.id) ? 'replaces yours' : 'new';
      return { id: def.id, name: def.name, yaml, status, problems: [] };
    } catch (e) {
      const problems = (e as { problems?: string[] }).problems ?? [(e as Error).message];
      return { id: String(r?.id ?? '?'), name: String(r?.name ?? '?'), yaml, status: 'problem', problems };
    }
  });
  return { name: typeof p.name === 'string' ? p.name : undefined, entries };
}
