import { compileCondition } from './conditions.js';
import { applyParams, combineParts, pruneUnsetParams, resolveParams, validateDefinition, DefinitionError } from './definition.js';
import { narrowing } from './narrow.js';
import { DATASETS, fetchDataset } from './datasets.js';
import { formatCell, getPath, labelFor, toDate } from './fields.js';
import type { Transport } from './transport.js';
import type { Cell, ColumnFormat, Condition, DatasetName, ReportDefinition, ReportResult, SourceSpec } from './types.js';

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
  /** Summarize by these fields instead of listing rows (overrides the report's own grouping). */
  groupBy?: string[];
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
  const def: ReportDefinition = { ...applyParams(pruned, params, now), columns: input.columns ?? [] };
  const warnings: string[] = [];
  const fetched: Record<string, number> = {};
  const progress = (dataset: DatasetName, count: number, total?: number) => {
    fetched[dataset] = count;
    const of = total !== undefined ? ` of ${total.toLocaleString('en-US')}` : '';
    opts.onProgress?.(`${DATASETS[dataset].label}: ${count.toLocaleString('en-US')}${of} read`);
  };

  if (opts.groupBy && opts.groupBy.length > 0) def.group = { ...(def.group ?? {}), by: opts.groupBy };
  const group = def.group;
  const groupColumns = group
    ? group.by.map((field) => {
        const c = def.columns.find((x) => x.field === field);
        return { field, label: c?.label ?? labelFor(field), format: c?.format ?? 'text', default: c?.default ?? '(empty)' };
      })
    : [];
  const groups = new Map<string, { cells: Cell[]; count: number }>();
  const rootAlias = def.from.as ?? DATASETS[def.from.dataset].alias;
  const where = def.where ? compileCondition(def.where, now) : undefined;
  const expandWhere = def.expand?.where ? compileCondition(def.expand.where, now) : undefined;
  const conditions = [def.filter, opts.scope].filter((c): c is Condition => c !== undefined);
  const finalFilter = conditions.length > 0 ? compileCondition({ all: conditions }, now) : undefined;

  // Ask ISC only for the parts of each record the report names. A whole identity with all its
  // access is large; ISC refuses pages that are too large, and most reports use a few fields.
  const everything = JSON.stringify([input, def, opts.scope ?? null, opts.groupBy ?? null]);
  const fieldsOf = (alias: string, also: string[] = []): string[] | undefined => {
    const found = new Set<string>(also.filter(Boolean));
    for (const m of everything.matchAll(new RegExp(`(?<![\\w.])${alias.replace(/[^\w]/g, '\\$&')}\\.([A-Za-z_@][\\w@-]*)`, 'g'))) found.add(m[1]!);
    return found.size ? [...found] : undefined;
  };

  // Joined datasets are loaded once and indexed by their key.
  const joins: { as: string; field: string; required: boolean; index: Map<string, Row> }[] = [];
  for (const j of def.joins ?? []) {
    const index = await loadIndex(j, j.on.equals, opts, progress, warnings, fieldsOf(j.as, [j.on.equals.split('.')[0]!]));
    joins.push({ as: j.as, field: j.on.field, required: j.required === true, index });
  }

  // Rows are reduced to their cells and sort keys straight away, so large
  // tenants do not keep every source document in memory.
  const sortKeys = (group ? [] : def.sort ?? []).map((s) => (s.startsWith('-') ? { path: s.slice(1), dir: -1 } : { path: s.replace(/^\+/, ''), dir: 1 }));
  const rows: { cells: Cell[]; keys: unknown[] }[] = [];
  const max = def.limit ?? Infinity;
  let truncated = false;
  let baseCount = 0;
  // Ask ISC only for records that can match the report's own conditions (see narrow.ts). The
  // conditions are still checked on every row below. `options.narrow: false` in a report turns it off.
  const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  const narrow = def.from.options?.['narrow'] === false ? { query: [], filter: [] } : narrowing(def.from.dataset, rootAlias, def.where, def.expand, now);
  // Nothing the report already asks is asked twice: the same term, or a date range on the same field.
  const haveQuery = list(def.from.query).join(' ');
  const rangeOn = (term: string) => /^([\w.]+):[<>]/.exec(term)?.[1];
  const moreQuery = narrow.query.filter((q) => !haveQuery.includes(q.replace(/^\((.*)\)$/s, '$1')) && !(rangeOn(q) && haveQuery.includes(`${rangeOn(q)}:`)));
  // List filters are joined with a plain "and", and only when the report's own filter has no "or".
  const haveFilter = list(def.from.filter);
  const moreFilter = haveFilter.some((f) => /\bor\b/i.test(f)) ? [] : narrow.filter.filter((f) => !haveFilter.some((h) => h.includes(f)));
  // Accounts joined to a small, required set of identities (a manager's team): ask ISC for the
  // accounts of those identities only, not every account on the source. The Accounts API documents
  // "identityId in (...)". Rows are still matched against the join below.
  const team = def.from.dataset === 'accounts' ? joins.find((j) => j.required && j.field === `${rootAlias}.identityId`) : undefined;
  if (team && team.index.size > 0 && team.index.size <= 60 && !haveFilter.some((f) => /\bor\b/i.test(f))) {
    moreFilter.push(`identityId in (${[...team.index.keys()].map((k) => `"${k.replace(/"/g, '')}"`).join(',')})`);
  }
  const from: SourceSpec = !moreQuery.length && !moreFilter.length ? def.from : {
    ...def.from,
    ...(moreQuery.length ? { query: [...list(def.from.query), ...moreQuery] } : {}),
    ...(moreFilter.length ? { filter: [...haveFilter, ...moreFilter].join(' and ') } : {}),
  };
  const fetchCtx = { transport: opts.transport, max: opts.previewLimit, onProgress: progress, onWarning: (m: string) => warnings.push(m), fields: fieldsOf(rootAlias) };
  // If ISC does not accept the narrower request (HTTP 400) before any record came back, the report
  // is read the way it was written. It takes longer and gives the same rows.
  const records = async function* (): AsyncGenerator<Record<string, unknown>> {
    if (from === def.from) return yield* fetchDataset(def.from, fetchCtx);
    let got = 0;
    try {
      for await (const doc of fetchDataset(from, fetchCtx)) {
        got++;
        yield doc;
      }
    } catch (e) {
      if (got > 0 || (e as { status?: number }).status !== 400) throw e;
      warnings.push('ISC did not accept the shorter request for this report, so every record was read instead. The result is the same; it only took longer.');
      yield* fetchDataset(def.from, fetchCtx);
    }
  };
  outer: for await (const doc of records()) {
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
      if (group) {
        const cells = groupColumns.map((c) => formatCell(getPath(r, c.field), c.format as ColumnFormat, c.default));
        const key = JSON.stringify(cells);
        const g = groups.get(key);
        if (g) g.count++;
        else groups.set(key, { cells, count: 1 });
        continue;
      }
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
  if (group) {
    // Largest groups first unless the report sorts by its group fields ("count" sorts by the count).
    const order = (def.sort ?? ['-count']).map((x) => {
      const dir = x.startsWith('-') ? -1 : 1;
      const path = x.replace(/^[-+]/, '');
      return { index: path === 'count' ? -1 : group.by.indexOf(path), dir };
    });
    const min = group.minCount ?? 1;
    const list = [...groups.values()].filter((g) => g.count >= min);
    list.sort((a, b) => {
      for (const o of order) {
        const r = o.index === -1 ? a.count - b.count : compareValues(a.cells[o.index], b.cells[o.index]);
        if (r !== 0) return r * o.dir;
      }
      for (let i = 0; i < a.cells.length; i++) {
        const r = compareValues(a.cells[i], b.cells[i]);
        if (r !== 0) return r;
      }
      return 0;
    });
    for (const g of list) rows.push({ cells: [...g.cells, g.count], keys: [] });
  }
  if (opts.previewLimit !== undefined && baseCount >= opts.previewLimit) {
    warnings.push(`Preview: only the first ${opts.previewLimit.toLocaleString('en-US')} ${DATASETS[def.from.dataset].label.toLowerCase()} were read.`);
  }

  if (sortKeys.length > 0) {
    rows.sort((a, b) => {
      for (let i = 0; i < sortKeys.length; i++) {
        // Empty values go last whichever way the column is sorted.
        const ea = isBlank(a.keys[i]);
        const eb = isBlank(b.keys[i]);
        if (ea !== eb) return ea ? 1 : -1;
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

  const columns = group
    ? [
        ...groupColumns.map((c) => ({ field: c.field, label: c.label, format: c.format as ColumnFormat })),
        { field: 'count', label: group.countLabel ?? 'Count', format: 'number' as ColumnFormat },
      ]
    : def.columns.map((c) => ({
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
  fields?: string[],
): Promise<Map<string, Row>> {
  const index = new Map<string, Row>();
  let duplicates = 0;
  for await (const doc of fetchDataset(spec, { transport: opts.transport, onProgress: progress, onWarning: (m) => warnings.push(m), fields })) {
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

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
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
