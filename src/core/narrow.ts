/**
 * Asks ISC for less.
 *
 * A report's own conditions (`where`, and `expand.where` for accounts and access) are checked on
 * every row on this computer. Where a condition can also be expressed to ISC, it is sent along, so
 * ISC returns only the records that can match instead of every identity or account.
 *
 * The rule that keeps this safe: what is sent to ISC is never stricter than the report's own
 * condition. A condition that cannot be expressed with certainty is simply not sent, and the report
 * still checks every row itself. So narrowing can only make a report faster, never change it.
 *
 * Only syntax ISC documents is used: field:true, NOT, _exists_, date ranges, and @accounts(...) /
 * @access(...) for nested items in search; `eq`, `in` and `ge` on documented fields for lists.
 */
import type { Comparison, Condition, DatasetName, ExpandSpec } from './types.js';

const DAY = 86_400_000;
const SEARCH: Partial<Record<DatasetName, true>> = { identities: true, events: true, accountActivities: true };
/** Lists inside an identity that ISC indexes as nested: reachable only through @name(...). */
const NESTED = new Set(['accounts', 'access', 'apps', 'owns']);
/** Fields that hold an object: _exists_ needs a field inside it. */
const LEAF: Record<string, string> = { manager: 'manager.name', owner: 'owner.name', identityProfile: 'identityProfile.name', source: 'source.name' };
/** Fields known to hold a single value, for which "has a value" can be asked of ISC. */
const SCALAR = /^(email|processingState|name|displayName|phone|employeeNumber|attributes\.[A-Za-z0-9_]+)$/;
const DATE = /^(created|modified|synced)$/;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const quote = (v: string) => `"${v.replace(/[\\"]/g, '\\$&')}"`;
const isComparison = (c: Condition): c is Comparison => 'field' in c;
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function relative(field: string, alias: string): string | undefined {
  return field.startsWith(`${alias}.`) ? field.slice(alias.length + 1) : undefined;
}

/** One condition on the dataset's own fields as a search query, or undefined when it cannot be said safely. */
function searchTerm(c: Condition, alias: string, now: Date): string | undefined {
  if ('all' in c) {
    // AND: any part that cannot be said is left out, which only widens the result.
    const parts = c.all.map((x) => searchTerm(x, alias, now)).filter((x): x is string => !!x);
    return parts.length ? (parts.length === 1 ? parts[0] : `(${parts.join(' AND ')})`) : undefined;
  }
  if ('any' in c) {
    // OR: every part must be sayable, or the whole is not.
    const parts = c.any.map((x) => searchTerm(x, alias, now));
    return parts.length && parts.every(Boolean) ? `(${parts.join(' OR ')})` : undefined;
  }
  if (!isComparison(c)) return undefined;
  const path = relative(c.field, alias);
  if (!path || NESTED.has(path.split('.')[0]!) || !/^[A-Za-z0-9_.]+$/.test(path)) return undefined;
  switch (c.op) {
    case 'isTrue':
      return `${path}:true`;
    case 'isFalse':
      // Not "field:false": a record without the field must stay in.
      return `NOT ${path}:true`;
    case 'missing':
      return `NOT _exists_:${LEAF[path] ?? path}`;
    case 'exists':
      return LEAF[path] ? `_exists_:${LEAF[path]}` : SCALAR.test(path) ? `_exists_:${path}` : undefined;
    case 'newerThanDays':
    case 'olderThanDays': {
      const n = Number(c.value);
      if (!DATE.test(path) || !Number.isFinite(n) || n < 0) return undefined;
      // A day of slack on the safe side; the report compares to the second itself.
      return c.op === 'newerThanDays' ? `${path}:>=${ymd(now.getTime() - (n + 1) * DAY)}` : `${path}:<=${ymd(now.getTime() - (n - 1) * DAY)}`;
    }
    case 'eq':
    case 'in': {
      // Identity attributes only, said the way the leaver screens already ask ISC:
      // attributes.cloudLifecycleState:("inactive" OR "terminated"). ISC matches these without
      // regard to case, as the report does.
      if (!/^attributes\.[A-Za-z0-9_]+$/.test(path) || c.ignoreCase === false) return undefined;
      const values = Array.isArray(c.value) ? c.value : [c.value];
      if (!values.length || values.length > 50 || !values.every((v) => typeof v === 'string' && v.trim() !== '' && !/[*?]/.test(v))) return undefined;
      return `${path}:(${(values as string[]).map(quote).join(' OR ')})`;
    }
    default:
      return undefined;
  }
}

/** Conditions on the items of an expanded list (accounts, access) as @name(...) terms. */
function nestedTerms(expand: ExpandSpec | undefined, alias: string): string[] {
  if (!expand || expand.keepEmpty || !expand.where) return [];
  const list = relative(expand.path, alias);
  if (list !== 'accounts' && list !== 'access') return [];
  const out: string[] = [];
  const each = 'all' in expand.where ? expand.where.all : [expand.where];
  for (const c of each) {
    if (!isComparison(c)) continue;
    const path = relative(c.field, expand.as);
    if (!path) continue;
    if (c.op === 'isTrue' && /^(privileged|disabled|locked|manuallyCorrelated)$/.test(path)) out.push(`@${list}(${path}:true)`);
    else if (c.op === 'eq' && path === 'type' && typeof c.value === 'string' && /^[A-Z_]{2,40}$/.test(c.value)) out.push(`@${list}(type:${c.value})`);
    else if ((c.op === 'in' || c.op === 'eq') && path === 'source.id') {
      const ids = (Array.isArray(c.value) ? c.value : [c.value]).map(String);
      if (ids.length && ids.length <= 50 && ids.every((x) => SAFE_ID.test(x))) out.push(`@${list}(source.id:(${ids.map(quote).join(' OR ')}))`);
    }
  }
  return out;
}

/** List filters ISC documents, per dataset: field in the report -> how it is said to ISC. */
function listFilter(dataset: DatasetName, where: Condition | undefined, alias: string, now: Date): string[] {
  if (!where) return [];
  const out: string[] = [];
  for (const c of 'all' in where ? where.all : [where]) {
    if (!isComparison(c)) continue;
    const path = relative(c.field, alias);
    if (!path) continue;
    const ids = (Array.isArray(c.value) ? c.value : [c.value]).map(String);
    const idList = (c.op === 'in' || c.op === 'eq') && ids.length > 0 && ids.length <= 50 && ids.every((x) => SAFE_ID.test(x));
    if (dataset === 'accounts') {
      if (path === 'uncorrelated' && c.op === 'isTrue') out.push('uncorrelated eq true');
      else if ((path === 'sourceId' || path === 'identityId') && idList) out.push(ids.length === 1 ? `${path} eq ${quote(ids[0]!)}` : `${path} in (${ids.map(quote).join(',')})`);
    } else if (dataset === 'entitlements') {
      if (path === 'source.id' && idList) out.push(ids.length === 1 ? `source.id eq ${quote(ids[0]!)}` : `source.id in (${ids.map(quote).join(',')})`);
    } else if (dataset === 'accessRequests') {
      const n = Number(c.value);
      if (path === 'created' && c.op === 'newerThanDays' && Number.isFinite(n) && n >= 0) out.push(`created ge ${new Date(now.getTime() - (n + 1) * DAY).toISOString().replace(/\.\d+Z$/, 'Z')}`);
    }
  }
  return out;
}

export interface Narrowing {
  /** Extra search terms, each ANDed with the report's own query. */
  query: string[];
  /** Extra list filters, each ANDed with the report's own filter. */
  filter: string[];
}

/** What can be asked of ISC for this report, beyond what the report already asks. */
export function narrowing(dataset: DatasetName, alias: string, where: Condition | undefined, expand: ExpandSpec | undefined, now: Date): Narrowing {
  if (SEARCH[dataset]) {
    // The parts of a top-level AND are separate terms, so one the report already asks is not repeated.
    const top = !where ? [] : 'all' in where ? where.all : [where];
    const own = top.map((c) => searchTerm(c, alias, now)).filter((x): x is string => !!x);
    const nested = dataset === 'identities' ? nestedTerms(expand, alias) : [];
    return { query: [...own, ...nested], filter: [] };
  }
  return { query: [], filter: listFilter(dataset, where, alias, now) };
}
