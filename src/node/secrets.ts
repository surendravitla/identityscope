import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Values the scheduled runs need when nobody is signed in to the screen:
 * tenant tokens, the mail password and webhook addresses. Environment
 * variables always take precedence.
 *
 * They are kept in the user's own profile folder (~/.identityscope) in
 * secrets.json, encrypted with AES-256-GCM. The encryption key is in
 * secrets.key:
 * - on Windows it is protected by Windows for the current user on this
 *   computer (DPAPI), so a copy of the folder, a backup or another user
 *   cannot read the secrets;
 * - elsewhere it is protected by owner-only file permissions only.
 * Files from earlier versions (plain values) are encrypted on first use.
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

const keyPath = (home: string) => join(home, 'secrets.key');
const FORMAT = 'identityscope-secrets';
const NAME = /^[A-Z][A-Z0-9_]*$/;

export type Protection = 'windows-user' | 'file-permissions';

/** Protects the encryption key. Windows uses DPAPI through PowerShell; tests can swap it. */
export interface KeyProtector {
  kind: Protection;
  protect(key: Buffer): string;
  unprotect(stored: string): Buffer;
}

const PS = (op: 'Protect' | 'Unprotect') =>
  `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); ` +
  `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))`;

export const windowsProtector: KeyProtector = {
  kind: 'windows-user',
  protect: (key) => runPowerShell(PS('Protect'), key.toString('base64')),
  unprotect: (stored) => Buffer.from(runPowerShell(PS('Unprotect'), stored), 'base64'),
};

export const fileProtector: KeyProtector = {
  kind: 'file-permissions',
  protect: (key) => key.toString('base64'),
  unprotect: (stored) => Buffer.from(stored, 'base64'),
};

function runPowerShell(script: string, input: string): string {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const v = out.trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(v)) throw new Error('Windows data protection returned an unexpected answer.');
  return v;
}

let protectorOverride: KeyProtector | undefined;
/** For tests only. */
export function setKeyProtector(p: KeyProtector | undefined): void {
  protectorOverride = p;
  keys.clear();
}

function protector(): KeyProtector {
  if (protectorOverride) return protectorOverride;
  const forced = process.env['IDENTITYSCOPE_SECRET_PROTECTION'];
  if (forced === 'file') return fileProtector;
  return process.platform === 'win32' ? windowsProtector : fileProtector;
}

// The key is unwrapped once per folder and kept in memory (unwrapping on Windows starts PowerShell).
const keys = new Map<string, Buffer>();
let lastProblem: string | undefined;

function writePrivate(p: string, text: string): void {
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, p);
  try {
    chmodSync(p, 0o600);
  } catch {
    /* not supported on every file system */
  }
}

function loadKey(home: string, create: boolean): Buffer | undefined {
  const cached = keys.get(home);
  if (cached) return cached;
  const kp = keyPath(home);
  if (existsSync(kp)) {
    const f = JSON.parse(readFileSync(kp, 'utf8')) as { protection: Protection; key: string };
    const p = f.protection === 'windows-user' ? (protectorOverride?.kind === 'windows-user' ? protectorOverride : windowsProtector) : fileProtector;
    const key = p.unprotect(f.key);
    if (key.length !== 32) throw new Error('The secrets key is damaged.');
    keys.set(home, key);
    return key;
  }
  if (!create) return undefined;
  const key = randomBytes(32);
  const p = protector();
  writePrivate(kp, JSON.stringify({ protection: p.kind, key: p.protect(key) }));
  keys.set(home, key);
  return key;
}

function seal(key: Buffer, name: string, value: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(name));
  const ct = Buffer.concat([c.update(value, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

function open(key: Buffer, name: string, sealed: string): string {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAAD(Buffer.from(name));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

interface SecretsFile {
  format: typeof FORMAT;
  version: 2;
  values: Record<string, string>;
}

function readRaw(home: string): { encrypted: SecretsFile | undefined; plain: Record<string, string> | undefined } {
  const p = secretsPath(home);
  if (!existsSync(p)) return { encrypted: undefined, plain: undefined };
  const data = JSON.parse(readFileSync(p, 'utf8')) as unknown;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { encrypted: undefined, plain: {} };
  const d = data as Partial<SecretsFile>;
  if (d.format === FORMAT && d.values && typeof d.values === 'object') return { encrypted: d as SecretsFile, plain: undefined };
  // Version 1: plain values.
  return { encrypted: undefined, plain: Object.fromEntries(Object.entries(data as Record<string, unknown>).filter(([k, v]) => NAME.test(k) && typeof v === 'string')) as Record<string, string> };
}

function save(home: string, values: Record<string, string>): void {
  const key = loadKey(home, true)!;
  const out: SecretsFile = { format: FORMAT, version: 2, values: {} };
  for (const [k, v] of Object.entries(values)) out.values[k] = seal(key, k, v);
  writePrivate(secretsPath(home), JSON.stringify(out, null, 2));
}

export function readSecrets(home = appHome()): Record<string, string> {
  try {
    const { encrypted, plain } = readRaw(home);
    if (plain) {
      // Encrypt values saved by an earlier version, once.
      if (Object.keys(plain).length) {
        try {
          save(home, plain);
        } catch (e) {
          lastProblem = `Saved secrets are not encrypted yet: ${(e as Error).message}`;
        }
      }
      return plain;
    }
    if (!encrypted) return {};
    const key = loadKey(home, false);
    if (!key) throw new Error('the key file secrets.key is missing');
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(encrypted.values)) if (NAME.test(k)) out[k] = open(key, k, v);
    lastProblem = undefined;
    return out;
  } catch (e) {
    lastProblem = `Saved secrets could not be read (${(e as Error).message}). They only open for the same Windows user on the same computer. To start over, delete secrets.json and secrets.key in ${home} and enter them again.`;
    return {};
  }
}

export function writeSecrets(changes: Record<string, string | undefined>, home = appHome()): void {
  for (const k of Object.keys(changes)) if (!NAME.test(k)) throw new Error(`Invalid secret name ${k}`);
  const current = readSecrets(home);
  if (lastProblem && existsSync(secretsPath(home)) && readRaw(home).encrypted && !keys.get(home)) {
    // Never overwrite secrets we could not open with a new key: that would destroy them for good.
    throw new Error(lastProblem);
  }
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined || v === '') delete current[k];
    else current[k] = v;
  }
  save(home, current);
}

/** How the saved secrets are protected, for the health check and the support file. Never includes values. */
export function secretsStatus(home = appHome()): { count: number; protection: Protection | 'none' | 'not encrypted'; problem?: string } {
  let protection: Protection | 'none' | 'not encrypted' = 'none';
  try {
    const { plain } = readRaw(home);
    if (plain && Object.keys(plain).length) protection = 'not encrypted';
    else if (existsSync(keyPath(home))) protection = (JSON.parse(readFileSync(keyPath(home), 'utf8')) as { protection: Protection }).protection;
  } catch {
    protection = 'not encrypted';
  }
  const count = Object.keys(readSecrets(home)).length;
  return { count, protection, problem: lastProblem };
}

/** Environment variables first, then the saved values. */
export function mergedEnv(env: NodeJS.ProcessEnv = process.env, home = appHome()): NodeJS.ProcessEnv {
  const saved = readSecrets(home);
  const out: NodeJS.ProcessEnv = { ...saved };
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  return out;
}
