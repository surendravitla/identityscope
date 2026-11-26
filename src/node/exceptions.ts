/**
 * Accepted exceptions: a known finding that someone with authority accepted,
 * with a reason and an end date. Kept on this computer (exceptions.json,
 * owner-only), per tenant. Ended or expired exceptions stay in the file as a
 * record; they simply no longer apply.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface AcceptedException {
  id: string;
  tenant: string;
  check: string;
  checkLabel: string;
  /** The row's key, as the instant check shows it (for example "svc_backup | Active Directory"). */
  key: string;
  reason: string;
  acceptedBy: string;
  /** Last day it applies (YYYY-MM-DD). */
  until: string;
  created: string;
  /** Set when someone ended it early. */
  ended?: string;
  endedBy?: string;
}

const file = (home: string) => join(home, 'exceptions.json');

export function readExceptions(home: string): AcceptedException[] {
  try {
    return existsSync(file(home)) ? (JSON.parse(readFileSync(file(home), 'utf8')) as AcceptedException[]) : [];
  } catch {
    return [];
  }
}
const write = (home: string, list: AcceptedException[]) => writeFileSync(file(home), JSON.stringify(list, null, 2), { mode: 0o600 });

export type ExceptionState = 'in force' | 'expired' | 'ended';
export function stateOf(e: AcceptedException, now = new Date()): ExceptionState {
  if (e.ended) return 'ended';
  return e.until >= now.toISOString().slice(0, 10) ? 'in force' : 'expired';
}

/** Check id → keys of exceptions in force for this tenant. */
export function acceptedFor(home: string, tenant: string, now = new Date()): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const e of readExceptions(home)) if (e.tenant === tenant && stateOf(e, now) === 'in force') (out[e.check] ??= []).push(e.key);
  return out;
}

export function validateException(b: Record<string, unknown>, checks: { id: string; label: string }[], now = new Date()): { value?: Omit<AcceptedException, 'id' | 'tenant' | 'created'>; problems: string[] } {
  const problems: string[] = [];
  const check = checks.find((c) => c.id === b['check']);
  if (!check) problems.push('Unknown check');
  const key = String(b['key'] ?? '').trim();
  if (!key || key.length > 500) problems.push('The item to accept is missing or too long');
  const reason = String(b['reason'] ?? '').trim();
  if (reason.length < 5 || reason.length > 500) problems.push('Give a reason of 5 to 500 characters');
  const acceptedBy = String(b['acceptedBy'] ?? '').trim();
  if (acceptedBy.length < 2 || acceptedBy.length > 120) problems.push('Say who accepted it (2 to 120 characters)');
  const until = String(b['until'] ?? '').trim();
  const today = now.toISOString().slice(0, 10);
  const max = new Date(now.getTime() + 2 * 366 * 86_400_000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) problems.push('Give an end date');
  else if (until < today) problems.push('The end date is in the past');
  else if (until > max) problems.push('Accept for at most two years; review it again then');
  if (problems.length) return { problems };
  return { value: { check: check!.id, checkLabel: check!.label, key, reason, acceptedBy, until }, problems };
}

export function addException(home: string, tenant: string, v: Omit<AcceptedException, 'id' | 'tenant' | 'created'>, now = new Date()): AcceptedException {
  const list = readExceptions(home);
  // Accepting the same item again replaces the one in force.
  for (const e of list) if (e.tenant === tenant && e.check === v.check && e.key === v.key && stateOf(e, now) === 'in force') {
    e.ended = now.toISOString();
    e.endedBy = `${v.acceptedBy} (replaced)`;
  }
  const e: AcceptedException = { id: randomUUID(), tenant, created: now.toISOString(), ...v };
  list.push(e);
  write(home, list);
  return e;
}

export function endException(home: string, id: string, by: string, now = new Date()): AcceptedException | undefined {
  const list = readExceptions(home);
  const e = list.find((x) => x.id === id);
  if (!e || e.ended) return e;
  e.ended = now.toISOString();
  e.endedBy = by.slice(0, 120) || 'unknown';
  write(home, list);
  return e;
}
