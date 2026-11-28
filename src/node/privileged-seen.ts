/**
 * Who held which privileged entitlement at the last look, kept on this computer so the next look
 * can say what was gained in between. Owner-only file under <home>/privileged-seen/, one per
 * tenant: identity and entitlement IDs, plus the findings of the last 90 days.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrivilegedFinding } from '../core/threat-watch.js';

interface Store {
  version: 1;
  taken: string;
  keys: string[];
  findings: PrivilegedFinding[];
}

const KEEP_DAYS = 90;
const fileOf = (home: string, tenant: string) => join(home, 'privileged-seen', `${tenant.replace(/[^A-Za-z0-9.-]/g, '_')}.json`);

export function loadPrivileged(home: string, tenant: string): Store | undefined {
  const f = fileOf(home, tenant);
  if (!existsSync(f)) return undefined;
  try {
    const s = JSON.parse(readFileSync(f, 'utf8')) as Store;
    return s.version === 1 && Array.isArray(s.keys) ? s : undefined;
  } catch {
    return undefined;
  }
}

/** Saves the holdings of this look and adds its findings to the ones of the last 90 days. */
export function savePrivileged(home: string, tenant: string, taken: string, keys: string[], fresh: PrivilegedFinding[], earlier: PrivilegedFinding[] = []): PrivilegedFinding[] {
  const cutoff = new Date(Date.parse(taken) - KEEP_DAYS * 86_400_000).toISOString();
  const seen = new Set(fresh.map((f) => f.key));
  // Something found before and still held stays listed; found again counts once.
  const now = new Set(keys);
  const findings = [...fresh, ...earlier.filter((f) => f.found >= cutoff && !seen.has(f.key) && now.has(f.key))].slice(0, 50_000);
  const f = fileOf(home, tenant);
  mkdirSync(join(home, 'privileged-seen'), { recursive: true, mode: 0o700 });
  writeFileSync(`${f}.tmp`, JSON.stringify({ version: 1, taken, keys, findings } satisfies Store), { mode: 0o600 });
  renameSync(`${f}.tmp`, f);
  try {
    chmodSync(f, 0o600);
  } catch {
    /* Windows */
  }
  return findings;
}
