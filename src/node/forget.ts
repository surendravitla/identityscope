/**
 * "identityscope forget": what this computer has saved about tenants, and removing it.
 *
 * Covers the saved secrets (tokens, mail password, chat addresses, saved tenants' secrets), the
 * saved tenant list and the tenant and client ID remembered for Sign in with SailPoint.
 * Schedules, history and snapshots are left alone; delete the folder to remove those as well.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appHome, secretsPath } from './secrets.js';

export interface Saved {
  home: string;
  /** Whether a secrets file exists. Its names are not read here: listing must work when it cannot be opened. */
  secrets: boolean;
  tenants: number;
  signIn: boolean;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

export function whatIsSaved(home = appHome()): Saved {
  const tenants = readJson(join(home, 'tenants.json'));
  const list = Array.isArray(tenants) ? tenants : Array.isArray((tenants as { tenants?: unknown[] } | undefined)?.tenants) ? (tenants as { tenants: unknown[] }).tenants : [];
  const settings = readJson(join(home, 'settings.json')) as { signIn?: unknown } | undefined;
  return { home, secrets: existsSync(secretsPath(home)) || existsSync(join(home, 'secrets.key')), tenants: list.length, signIn: Boolean(settings?.signIn) };
}

/** Removes what whatIsSaved lists. Returns one line per thing removed. */
export function forgetSaved(home = appHome()): string[] {
  const done: string[] = [];
  const before = whatIsSaved(home);
  if (before.secrets) {
    rmSync(secretsPath(home), { force: true });
    rmSync(join(home, 'secrets.key'), { force: true });
    done.push('saved secrets (tokens, mail password, chat addresses)');
  }
  if (existsSync(join(home, 'tenants.json'))) {
    rmSync(join(home, 'tenants.json'), { force: true });
    done.push(`saved tenant list (${before.tenants} tenant${before.tenants === 1 ? '' : 's'})`);
  }
  if (before.signIn) {
    const path = join(home, 'settings.json');
    const { signIn: _gone, ...rest } = readJson(path) as Record<string, unknown>;
    writeFileSync(path, `${JSON.stringify(rest, null, 2)}\n`, { mode: 0o600 });
    done.push('tenant and client ID remembered for Sign in with SailPoint');
  }
  return done;
}
