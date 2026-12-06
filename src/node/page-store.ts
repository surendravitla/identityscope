/**
 * Small things pages keep on this computer, per tenant, in the program's own folder:
 * the settings of the Non-human identities page, and the account counts per source of past runs
 * of the accounts-per-source report. Numbers and words only, nothing about single accounts.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReportResult } from '../core/types.js';

function read<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function write(path: string, data: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  renameSync(tmp, path);
}

// ------------------------------------------------------------ Non-human identities: what the person chose

export interface NonHumanSettings {
  words?: string[];
  mode?: 'part' | 'edge' | 'any';
  askLimit?: number;
  unusedDays?: number;
  /** Source ID → account attribute that holds the last sign-in ("" for none). */
  signIn?: Record<string, string>;
}

const WORD = /^[A-Za-z0-9]{1,20}$/;
const ATTRIBUTE = /^[A-Za-z0-9_.\- ]{0,80}$/;

/** Only what the page can send, in the shapes it sends. */
export function cleanNonHumanSettings(b: Record<string, unknown>): NonHumanSettings {
  const out: NonHumanSettings = {};
  if (Array.isArray(b['words'])) out.words = b['words'].map(String).filter((w) => WORD.test(w)).slice(0, 40);
  if (b['mode'] === 'part' || b['mode'] === 'edge' || b['mode'] === 'any') out.mode = b['mode'];
  const n = (v: unknown, min: number, max: number) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Math.round(Number(v)))) : undefined);
  if (b['askLimit'] !== undefined) out.askLimit = n(b['askLimit'], 0, 2000);
  if (b['unusedDays'] !== undefined) out.unusedDays = n(b['unusedDays'], 7, 730);
  if (b['signIn'] && typeof b['signIn'] === 'object' && !Array.isArray(b['signIn'])) {
    out.signIn = {};
    for (const [k, v] of Object.entries(b['signIn'] as Record<string, unknown>).slice(0, 500)) if (/^[A-Za-z0-9-]+$/.test(k) && typeof v === 'string' && ATTRIBUTE.test(v)) out.signIn[k] = v;
  }
  return out;
}

export function readNonHumanSettings(home: string, tenant: string): NonHumanSettings {
  return read<Record<string, NonHumanSettings>>(join(home, 'nonhuman-settings.json'), {})[tenant] ?? {};
}

export function saveNonHumanSettings(home: string, tenant: string, s: NonHumanSettings): void {
  mkdirSync(home, { recursive: true });
  const path = join(home, 'nonhuman-settings.json');
  const all = read<Record<string, NonHumanSettings>>(path, {});
  all[tenant] = s;
  write(path, all);
}

// ------------------------------------------------------------ account counts per source, over time

export interface SourceCount {
  name: string;
  accounts: number | null;
  uncorrelated: number | null;
  disabled: number | null;
  uncorrelatedActive: number | null;
}

export interface CountPoint {
  at: string;
  /** The run covered chosen sources only. */
  partial?: boolean;
  sources: Record<string, SourceCount>;
}

const KEEP_DAYS = 400;
const countsPath = (home: string) => join(home, 'source-counts.json');

/** A full run of the accounts-per-source report as one point. Returns false for any other result. */
export function rememberSourceCounts(home: string, tenant: string, result: ReportResult, now = new Date()): boolean {
  if (result.definition.id !== 'accounts-by-source') return false;
  // A run for chosen sources holds only those. It counts for their own trend, not for the total of all sources.
  const chosen = result.params['sources'];
  const partial = Boolean(Array.isArray(chosen) ? chosen.length : chosen);
  const col = (label: string) => result.columns.findIndex((c) => c.label === label);
  const [id, name, all, un, dis, unAct] = ['Source ID', 'Source', 'Accounts', 'Uncorrelated', 'Disabled', 'Uncorrelated and active'].map(col);
  if (id === undefined || id < 0 || all === undefined || all < 0 || !result.rows.length) return false;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const sources: Record<string, SourceCount> = {};
  for (const r of result.rows) {
    const key = String(r[id] ?? '');
    if (!key) continue;
    sources[key] = { name: String(r[name!] ?? key), accounts: num(r[all]), uncorrelated: num(r[un!]), disabled: num(r[dis!]), uncorrelatedActive: num(r[unAct!]) };
  }
  mkdirSync(home, { recursive: true });
  const file = read<Record<string, CountPoint[]>>(countsPath(home), {});
  const oldest = now.getTime() - KEEP_DAYS * 86_400_000;
  file[tenant] = [...(file[tenant] ?? []).filter((p) => Date.parse(p.at) >= oldest), { at: now.toISOString(), ...(partial ? { partial: true } : {}), sources }];
  write(countsPath(home), file);
  return true;
}

export function sourceCountHistory(home: string, tenant: string, days: number, now = new Date()): CountPoint[] {
  const from = now.getTime() - days * 86_400_000;
  return (read<Record<string, CountPoint[]>>(countsPath(home), {})[tenant] ?? []).filter((p) => Date.parse(p.at) >= from).sort((a, b) => a.at.localeCompare(b.at));
}
