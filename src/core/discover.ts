import { DATASETS, fetchDataset, type FieldInfo } from './datasets.js';
import { labelFor } from './fields.js';
import { pageList, pageSearch, type Transport } from './transport.js';
import type { DatasetName, PickKind } from './types.js';

export interface DiscoveredField {
  path: string;
  label: string;
  type: FieldInfo['type'];
  /** Most common values in the sample (text only, at most 50). */
  values: string[];
  /** In the catalog (false: found only in this tenant's data, e.g. a custom identity attribute). */
  known: boolean;
}

export interface Discovery {
  dataset: DatasetName;
  sampled: number;
  fields: DiscoveredField[];
  /** Fields of the elements of each expandable list, keyed by the list's path. */
  items: Record<string, DiscoveredField[]>;
}

const MAX_VALUES = 50;
const MAX_DEPTH = 4;

class Collector {
  private seen = new Map<string, { type: FieldInfo['type']; counts: Map<string, number> }>();
  add(path: string, v: unknown): void {
    let e = this.seen.get(path);
    const type: FieldInfo['type'] = typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'number' : Array.isArray(v) ? 'list' : looksLikeDate(v) ? 'date' : 'string';
    if (!e) this.seen.set(path, (e = { type, counts: new Map() }));
    if (typeof v === 'string' && v !== '' && v.length <= 120 && type !== 'date') e.counts.set(v, (e.counts.get(v) ?? 0) + 1);
    if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' && x.length <= 120) e.counts.set(x, (e.counts.get(x) ?? 0) + 1);
  }
  result(catalog: FieldInfo[]): DiscoveredField[] {
    const known = new Map(catalog.map((f) => [f.path, f]));
    const out: DiscoveredField[] = [];
    for (const [path, e] of this.seen) {
      const k = known.get(path);
      const values = [...e.counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_VALUES).map(([v]) => v);
      out.push({ path, label: k?.label ?? labelFor(path), type: k?.type ?? e.type, values, known: Boolean(k) });
    }
    // Catalog fields that were empty in the sample are still offered.
    for (const f of catalog) if (!this.seen.has(f.path)) out.push({ path: f.path, label: f.label, type: f.type, values: [], known: true });
    return out.sort((a, b) => Number(b.known) - Number(a.known) || a.label.localeCompare(b.label));
  }
}

function looksLikeDate(v: unknown): boolean {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v);
}

function walk(v: unknown, prefix: string, depth: number, c: Collector, onList: (path: string, items: unknown[]) => void): void {
  if (v === null || v === undefined) return;
  if (Array.isArray(v)) {
    if (v.some((x) => x !== null && typeof x === 'object')) onList(prefix, v);
    else c.add(prefix, v);
    return;
  }
  if (typeof v === 'object') {
    if (depth >= MAX_DEPTH) return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!/^[A-Za-z_][\w-]*$/.test(k)) continue;
      walk(x, prefix ? `${prefix}.${k}` : k, depth + 1, c, onList);
    }
    return;
  }
  c.add(prefix, v);
}

/**
 * Reads a sample of a dataset and lists the fields that actually hold data,
 * including attributes that exist only in this tenant, with their most common
 * values. Used by the report designer for field choices and value suggestions.
 */
export async function discoverFields(t: Transport, dataset: DatasetName, sample = 300): Promise<Discovery> {
  const info = DATASETS[dataset];
  const root = new Collector();
  const lists = new Map<string, Collector>();
  let n = 0;
  for await (const doc of fetchDataset({ dataset }, { transport: t, max: sample })) {
    n++;
    walk(doc, '', 0, root, (path, items) => {
      if (!info.itemFields?.[path]) return;
      let c = lists.get(path);
      if (!c) lists.set(path, (c = new Collector()));
      for (const item of items.slice(0, 50)) walk(item, '', 0, c, () => undefined);
    });
  }
  const items: Record<string, DiscoveredField[]> = {};
  for (const [path, catalog] of Object.entries(info.itemFields ?? {})) items[path] = (lists.get(path) ?? new Collector()).result(catalog);
  const fields = root.result(info.fields).filter((f) => !(info.itemFields && f.path in info.itemFields) || f.known);
  return { dataset, sampled: n, fields, items };
}

export interface PickOption {
  value: string;
  label: string;
  hint?: string;
}

/** Choices for a parameter's drop-down: tenant objects by ID, labelled by name. */
export async function pickOptions(t: Transport, kind: PickKind): Promise<PickOption[]> {
  const out: PickOption[] = [];
  if (kind === 'sources') {
    for await (const s of pageList(t, '/sources/v1', {})) {
      out.push({ value: String(s['id']), label: String(s['name'] ?? s['id']), hint: typeof s['type'] === 'string' ? s['type'] : undefined });
    }
  } else if (kind === 'lifecycleStates') {
    // The lifecycle states of every identity profile, by technical name: that is the value an
    // identity carries in cloudLifecycleState. The same state in several profiles is listed once.
    const seen = new Map<string, { label: string; profiles: string[] }>();
    for await (const p of pageList(t, '/identity-profiles/v1', {})) {
      const res = await t.request({ method: 'GET', path: `/identity-profiles/v1/${encodeURIComponent(String(p['id']))}/lifecycle-states`, query: { limit: 250 } });
      for (const st of Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : []) {
        const tech = String(st['technicalName'] ?? '').trim();
        if (tech === '') continue;
        const e = seen.get(tech) ?? { label: String(st['name'] ?? tech), profiles: [] };
        e.profiles.push(String(p['name'] ?? p['id']));
        seen.set(tech, e);
      }
    }
    for (const [tech, e] of seen) out.push({ value: tech, label: e.label === tech ? tech : `${e.label} (${tech})`, hint: e.profiles.length > 3 ? `${e.profiles.length} identity profiles` : e.profiles.join(', ') });
  } else {
    const index = kind === 'roles' ? 'roles' : 'accessprofiles';
    for await (const d of pageSearch(t, [index], '*', { includeNested: false, fields: ['id', 'name', 'source'] })) {
      const source = (d['source'] as { name?: string } | undefined)?.name;
      out.push({ value: String(d['id']), label: String(d['name'] ?? d['id']), hint: source });
    }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}
