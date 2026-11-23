import { compileCondition } from './conditions.js';
import { applyParams, combineParts, pruneUnsetParams, resolveParams, validateDefinition, DefinitionError } from './definition.js';
import { DATASETS, fetchDataset } from './datasets.js';
import { formatCell, getPath, labelFor, toDate } from './fields.js';
import type { Transport } from './transport.js';
import type { Cell, Condition, DatasetName, ReportDefinition, ReportResult, SourceSpec } from './types.js';

export interface RunOptions {
  transport: Transport;
  params?: Record<string, unknown>;
  /**
   * Restriction that always applies, on top of the report's own filters. The
   * scheduled runner uses it to limit an application owner to their own data.
   */
  scope?: Condition;
  /** Stop after this many base documents (fast previews). */
  previewLimit?: number;
  now?: Date;
  onProgress?: (message: string) => void;
}

type Row = Record<string, unknown>;

export async function runReport(input: ReportDefinition, opts: RunOptions): Promise<ReportResult> {
  const started = Date.now();
  const problems = validateDefinition(input);
  if (problems.length > 0) throw new DefinitionError(`Invalid report definition "${input.id ?? '?'}"`, problems);
  const now = opts.now ?? new Date();
  const params = resolveParams(input, opts.params ?? {});
  // Columns keep their placeholders; everything that reads data gets the values.
  const combine = (src: SourceSpec): SourceSpec => {
    const out: SourceSpec = { ...src };
    const q = combineParts(src.query, ' AND ', params);
    const f = combineParts(src.filter, ' and ', params);
    if (q === undefined) delete out.query;
    else out.query = q;
    if (f === undefined) delete out.filter;
    else out.filter = f;
    return out;
  };
  const pruned: ReportDefinition = {
    ...input,
    from: combine(input.from),
    joins: input.joins?.map((j) => ({ ...j, ...combine(j) })),
    where: pruneUnsetParams(input.where, params),
    filter: pruneUnsetParams(input.filter, params),
    expand: input.expand ? { ...input.expand, where: pruneUnsetParams(input.expand.where, params) } : undefined,
    columns: [],
  };
  const def: ReportDefinition = { ...applyParams(pruned, params, now), columns: input.columns };
  const warnings: string[] = [];
  const fetched: Record<string, number> = {};
  const progress = (dataset: DatasetName, count: number, total?: number) => {
    fetched[dataset] = count;
    const of = total !== undefined ? ` of ${total.toLocaleString('en-US')}` : '';
    opts.onProgress?.(`${DATASETS[dataset].label}: ${count.toLocaleString('en-US')}${of} read`);
  };

  const rootAlias = def.from.as ?? DATASETS[def.from.dataset].alias;
  const where = def.where ? compileCondition(def.where, now) : undefined;
  const expandWhere = def.expand?.where ? compileCondition(def.expand.where, now) : undefined;
  const conditions = [def.filter, opts.scope].filter((c): c is Condition => c !== undefined);
  const finalFilter = conditions.length > 0 ? compileCondition({ all: conditions }, now) : undefined;

  // Joined datasets are loaded once and indexed by their key.
  const joins: { as: string; field: string; required: boolean; index: Map<string, Row> }[] = [];
  for (const j of def.joins ?? []) {
    const index = await loadIndex(j, j.on.equals, opts, progress, warnings);
    joins.push({ as: j.as, field: j.on.field, required: j.required === true, index });
  }

  // Rows are reduced to their cells and sort keys straight away, so large
  // tenants do not keep every source document in memory.
  const sortKeys = (def.sort ?? []).map((s) => (s.startsWith('-') ? { path: s.slice(1), dir: -1 } : { path: s.replace(/^\+/, ''), dir: 1 }));
  const rows: { cells: Cell[]; keys: unknown[] }[] = [];
  const max = def.limit ?? Infinity;
  let truncated = false;
  let baseCount = 0;
  outer: for await (const doc of fetchDataset(def.from, { transport: opts.transport, max: opts.previewLimit, onProgress: progress })) {
    baseCount++;
    const base: Row = { [rootAlias]: doc };
    if (where && !where(base)) continue;
    const expanded: Row[] = [];
    if (def.expand) {
      const list = getPath(base, def.expand.path);
      const items = Array.isArray(list) ? list : list === undefined || list === null ? [] : [list];
      for (const item of items) {
        const r = { ...base, [def.expand.as]: item };
        if (!expandWhere || expandWhere(r)) expanded.push(r);
      }
      if (expanded.length === 0 && def.expand.keepEmpty) expanded.push({ ...base, [def.expand.as]: null });
    } else {
      expanded.push(base);
    }
    for (const r of expanded) {
      let keep = true;
      for (const j of joins) {
        const key = keyOf(getPath(r, j.field));
        const match = key === undefined ? undefined : j.index.get(key);
        if (!match && j.required) {
          keep = false;
          break;
        }
        r[j.as] = match ?? null;
      }
      if (!keep) continue;
      if (finalFilter && !finalFilter(r)) continue;
      rows.push({
        cells: def.columns.map((c) => formatCell(getPath(r, c.field), c.format, c.default)),
        keys: sortKeys.map((k) => getPath(r, k.path)),
      });
      if (rows.length >= max && sortKeys.length === 0) {
        truncated = true;
        break outer;
      }
    }
  }
  fetched[def.from.dataset] = Math.max(fetched[def.from.dataset] ?? 0, baseCount);
  if (opts.previewLimit !== undefined && baseCount >= opts.previewLimit) {
    warnings.push(`Preview: only the first ${opts.previewLimit.toLocaleString('en-US')} ${DATASETS[def.from.dataset].label.toLowerCase()} were read.`);
  }

  if (sortKeys.length > 0) {
    rows.sort((a, b) => {
      for (let i = 0; i < sortKeys.length; i++) {
        const r = compareValues(a.keys[i], b.keys[i]);
        if (r !== 0) return r * sortKeys[i]!.dir;
      }
      return 0;
    });
  }
  if (rows.length > max) {
    rows.length = max;
    truncated = true;
  }
  if (truncated) warnings.push(`Limited to the first ${max.toLocaleString('en-US')} rows.`);

  const columns = def.columns.map((c) => ({
    field: c.field,
    label: c.label ?? labelFor(c.field),
    format: c.format ?? 'text',
  }));
  const out: Cell[][] = rows.map((r) => r.cells);

  return {
    definition: input,
    params,
    columns,
    rows: out,
    generatedAt: now.toISOString(),
    tenant: opts.transport.label,
    stats: { fetched, rows: out.length, truncated, durationMs: Date.now() - started },
    warnings,
    scope: opts.scope,
  };
}

async function loadIndex(
  spec: SourceSpec,
  keyPath: string,
  opts: RunOptions,
  progress: (d: DatasetName, n: number, total?: number) => void,
  warnings: string[],
): Promise<Map<string, Row>> {
  const index = new Map<string, Row>();
  let duplicates = 0;
  for await (const doc of fetchDataset(spec, { transport: opts.transport, onProgress: progress })) {
    const key = keyOf(getPath(doc, keyPath));
    if (key === undefined) continue;
    if (index.has(key)) duplicates++;
    else index.set(key, doc);
  }
  if (duplicates > 0) {
    warnings.push(`${duplicates} ${DATASETS[spec.dataset].label.toLowerCase()} share a "${keyPath}" with another one; the first match was used.`);
  }
  return index;
}

function keyOf(v: unknown): string | undefined {
  if (Array.isArray(v)) v = v[0];
  if (v === undefined || v === null || v === '') return undefined;
  return String(v).toLowerCase();
}

function compareValues(a: unknown, b: unknown): number {
  const ea = a === undefined || a === null || a === '';
  const eb = b === undefined || b === null || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1; // empty values last
  if (Array.isArray(a)) a = a[0];
  if (Array.isArray(b)) b = b[0];
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const da = toDate(a);
  const db = toDate(b);
  if (da && db) return da.getTime() - db.getTime();
  return String(a).localeCompare(String(b), 'en', { sensitivity: 'base', numeric: true });
}
