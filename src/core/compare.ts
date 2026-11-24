/**
 * Compares the configuration of two tenants (for example sandbox and
 * production) by object name: what exists only in one, and what differs.
 * IDs, timestamps and secrets are ignored. Read-only on both tenants.
 */
import { redactSecrets } from './tenant.js';
import { pageList, pageSearch, type Transport } from './transport.js';

export type CompareKind = 'sources' | 'transforms' | 'roles' | 'accessProfiles' | 'identityProfiles' | 'workflows';
export const COMPARE_KINDS: { kind: CompareKind; label: string }[] = [
  { kind: 'sources', label: 'Sources' },
  { kind: 'transforms', label: 'Transforms' },
  { kind: 'identityProfiles', label: 'Identity profiles' },
  { kind: 'roles', label: 'Roles' },
  { kind: 'accessProfiles', label: 'Access profiles' },
  { kind: 'workflows', label: 'Workflows' },
];

const VOLATILE = new Set(['id', 'created', 'modified', 'synced', '_type', '_version', 'pod', 'org', 'lastUpdated', 'lastAggregated', 'since', 'healthy', 'status', 'executionCount', 'failureCount', 'creator', 'modifiedBy', 'cloudExternalId', 'cloudDisplayName', 'cloudCacheUpdate', 'hasFullAggregationCompleted', 'deltaAggregationEnabled', 'lastAggregatedRows', 'version', 'internal']);
const ID = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Turns an object into a comparable form: names instead of references, no IDs, no timestamps, sorted lists. */
export function normalize(v: unknown): unknown {
  if (Array.isArray(v)) {
    const items = v.map(normalize).filter((x) => x !== undefined);
    const named = items.every((x) => x && typeof x === 'object' && !Array.isArray(x) && typeof (x as Record<string, unknown>)['name'] === 'string');
    if (named) return [...items].sort((a, b) => String((a as Record<string, unknown>)['name']).localeCompare(String((b as Record<string, unknown>)['name'])));
    if (items.every((x) => typeof x === 'string')) return [...items].sort();
    return items;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // A reference such as { type: 'IDENTITY', id: '...', name: 'Bob' } compares by its name.
    const keys = Object.keys(o);
    if (keys.length <= 3 && typeof o['name'] === 'string' && typeof o['id'] === 'string' && keys.every((k) => ['type', 'id', 'name'].includes(k))) return o['name'];
    const out: Record<string, unknown> = {};
    for (const k of keys.sort()) {
      if (VOLATILE.has(k)) continue;
      const x = normalize(o[k]);
      if (x === undefined || x === null || (Array.isArray(x) && x.length === 0) || (typeof x === 'object' && !Array.isArray(x) && Object.keys(x as object).length === 0)) continue;
      out[k] = x;
    }
    return out;
  }
  if (typeof v === 'string' && (ID.test(v) || TIME.test(v))) return undefined;
  return v;
}

export interface Difference {
  path: string;
  a: string;
  b: string;
}

const short = (v: unknown) => {
  if (v === undefined) return '(missing)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};

export function differences(a: unknown, b: unknown, path = '', out: Difference[] = [], max = 60): Difference[] {
  if (out.length >= max) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  const isObj = (x: unknown) => x && typeof x === 'object' && !Array.isArray(x);
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a as object), ...Object.keys(b as object)])].sort();
    for (const k of keys) differences((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out, max);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.every((x) => typeof x === 'string') && b.every((x) => typeof x === 'string')) {
    const onlyA = (a as string[]).filter((x) => !(b as string[]).includes(x));
    const onlyB = (b as string[]).filter((x) => !(a as string[]).includes(x));
    out.push({ path: path || '(value)', a: onlyA.length ? `only here: ${onlyA.join(', ')}` : '(same items)', b: onlyB.length ? `only here: ${onlyB.join(', ')}` : '(same items)' });
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => differences(x, b[i], `${path}[${i}]`, out, max));
    return out;
  }
  out.push({ path: path || '(value)', a: short(a), b: short(b) });
  return out;
}

const names = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]).map((x) => String(x['name'] ?? x['id'])).sort() : []);
const ref = (v: unknown) => (v && typeof v === 'object' ? String((v as Record<string, unknown>)['name'] ?? '') || undefined : undefined);

/** One tenant's objects of a kind, by name, in comparable form. */
export async function snapshot(t: Transport, kind: CompareKind): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const put = (name: unknown, v: unknown) => out.set(String(name), normalize(redactSecrets(v)));
  if (kind === 'sources') for await (const s of pageList(t, '/sources/v1', {})) put(s['name'], s);
  if (kind === 'transforms') for await (const x of pageList(t, '/transforms/v1', {})) if (x['internal'] !== true) put(x['name'], { type: x['type'], attributes: x['attributes'] });
  if (kind === 'identityProfiles') for await (const p of pageList(t, '/identity-profiles/v1', {})) put(p['name'], p);
  if (kind === 'workflows') for await (const w of pageList(t, '/workflows/v1', {})) put(w['name'], w);
  if (kind === 'roles') {
    for await (const r of pageSearch(t, ['roles'], '*', { includeNested: true })) {
      put(r['name'], { description: r['description'], owner: ref(r['owner']), enabled: r['enabled'], requestable: r['requestable'], accessProfiles: names(r['accessProfiles']), entitlements: names(r['entitlements']), tags: r['tags'] });
    }
  }
  if (kind === 'accessProfiles') {
    for await (const p of pageSearch(t, ['accessprofiles'], '*', { includeNested: true })) {
      put(p['name'], { description: p['description'], owner: ref(p['owner']), source: ref(p['source']), enabled: p['enabled'], requestable: p['requestable'], entitlements: names(p['entitlements']), tags: p['tags'] });
    }
  }
  return out;
}

export interface KindComparison {
  kind: CompareKind;
  label: string;
  onlyA: string[];
  onlyB: string[];
  different: { name: string; differences: Difference[] }[];
  same: number;
  error?: string;
}

/** Compares two sets of objects of one kind by name. */
export function compareMaps(kind: CompareKind, label: string, sa: Map<string, unknown>, sb: Map<string, unknown>): KindComparison {
  const onlyA = [...sa.keys()].filter((k) => !sb.has(k)).sort();
  const onlyB = [...sb.keys()].filter((k) => !sa.has(k)).sort();
  const different: KindComparison['different'] = [];
  let same = 0;
  for (const [name, va] of [...sa.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (!sb.has(name)) continue;
    const d = differences(va, sb.get(name));
    if (d.length) different.push({ name, differences: d });
    else same++;
  }
  return { kind, label, onlyA, onlyB, different, same };
}

export async function compareTenants(a: Transport, b: Transport, kinds: CompareKind[], onProgress?: (m: string) => void): Promise<KindComparison[]> {
  const out: KindComparison[] = [];
  for (const { kind, label } of COMPARE_KINDS.filter((k) => kinds.includes(k.kind))) {
    onProgress?.(`Comparing ${label.toLowerCase()}...`);
    try {
      const [sa, sb] = await Promise.all([snapshot(a, kind), snapshot(b, kind)]);
      out.push(compareMaps(kind, label, sa, sb));
    } catch (e) {
      const st = (e as { status?: number }).status;
      out.push({ kind, label, onlyA: [], onlyB: [], different: [], same: 0, error: st === 403 ? 'No permission on one of the tenants.' : (e as Error).message });
    }
  }
  return out;
}
