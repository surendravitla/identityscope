import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Values the scheduled runs need when nobody is signed in to the screen:
 * the tenant token, the mail password and webhook addresses. Stored in the
 * user's own profile folder (~/.identityscope/secrets.json; installs from before the rename keep ~/.isc-reports) with owner-only
 * permissions, like other command-line tools keep their tokens. Environment
 * variables always take precedence.
 */
export function appHome(): string {
  const set = process.env['IDENTITYSCOPE_HOME'] ?? process.env['ISC_REPORTS_HOME'];
  if (set) return set;
  // Installs from before the rename keep their folder, so saved tenants and schedules stay.
  const now = join(homedir(), '.identityscope');
  const before = join(homedir(), '.isc-reports');
  return !existsSync(now) && existsSync(before) ? before : now;
}

export function secretsPath(home = appHome()): string {
  return join(home, 'secrets.json');
}

export function readSecrets(home = appHome()): Record<string, string> {
  const p = secretsPath(home);
  if (!existsSync(p)) return {};
  try {
    const data = JSON.parse(readFileSync(p, 'utf8')) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

export function writeSecrets(changes: Record<string, string | undefined>, home = appHome()): void {
  const current = readSecrets(home);
  for (const [k, v] of Object.entries(changes)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(k)) throw new Error(`Invalid secret name ${k}`);
    if (v === undefined || v === '') delete current[k];
    else current[k] = v;
  }
  const p = secretsPath(home);
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(current, null, 2), { mode: 0o600 });
  renameSync(tmp, p);
  try {
    chmodSync(p, 0o600);
  } catch {
    /* not supported on every file system */
  }
}

/** Environment variables first, then the saved values. */
export function mergedEnv(env: NodeJS.ProcessEnv = process.env, home = appHome()): NodeJS.ProcessEnv {
  const saved = readSecrets(home);
  const out: NodeJS.ProcessEnv = { ...saved };
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  return out;
}
