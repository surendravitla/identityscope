import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { validateCondition } from './conditions.js';
import { DATASETS } from './datasets.js';
import type { Condition, ReportDefinition } from './types.js';

export class DefinitionError extends Error {
  constructor(
    message: string,
    readonly problems: string[],
  ) {
    super(`${message}\n  - ${problems.join('\n  - ')}`);
    this.name = 'DefinitionError';
  }
}

export function parseDefinition(text: string, origin = 'report'): ReportDefinition {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    throw new DefinitionError(`Cannot read ${origin}`, [(e as Error).message]);
  }
  const problems = validateDefinition(data);
  if (problems.length > 0) throw new DefinitionError(`Invalid report definition in ${origin}`, problems);
  return data as ReportDefinition;
}

export function toYaml(def: ReportDefinition): string {
  return stringifyYaml(def, { lineWidth: 0 });
}

const ID = /^[a-z0-9][a-z0-9-]*$/;

export function validateDefinition(data: unknown): string[] {
  const p: string[] = [];
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return ['the report must be an object'];
  const d = data as Record<string, unknown>;
  if (typeof d['id'] !== 'string' || !ID.test(d['id'])) p.push('id: required, lowercase letters, digits and dashes');
  if (typeof d['name'] !== 'string' || d['name'].trim() === '') p.push('name: required');
  const aliases = new Set<string>();

  const from = d['from'] as Record<string, unknown> | undefined;
  if (!from || typeof from !== 'object') {
    p.push('from: required');
  } else {
    p.push(...validateSource(from, 'from', true));
    const ds = DATASETS[from['dataset'] as keyof typeof DATASETS];
    if (ds) aliases.add((from['as'] as string) ?? ds.alias);
  }

  if (d['where'] !== undefined) p.push(...validateCondition(d['where'], 'where'));

  if (d['expand'] !== undefined) {
    const e = d['expand'] as Record<string, unknown>;
    if (typeof e !== 'object' || e === null) p.push('expand: must be an object');
    else {
      if (typeof e['path'] !== 'string' || e['path'] === '') p.push('expand.path: required');
      if (typeof e['as'] !== 'string' || e['as'] === '') p.push('expand.as: required');
      else if (aliases.has(e['as'])) p.push(`expand.as: "${e['as']}" is already used`);
      else aliases.add(e['as']);
      if (e['where'] !== undefined) p.push(...validateCondition(e['where'], 'expand.where'));
    }
  }

  if (d['joins'] !== undefined) {
    if (!Array.isArray(d['joins'])) p.push('joins: must be a list');
    else
      d['joins'].forEach((j: Record<string, unknown>, i: number) => {
        const at = `joins[${i}]`;
        p.push(...validateSource(j, at, false));
        if (typeof j['as'] !== 'string' || j['as'] === '') p.push(`${at}.as: required`);
        else if (aliases.has(j['as'])) p.push(`${at}.as: "${j['as']}" is already used`);
        else aliases.add(j['as']);
        const on = j['on'] as Record<string, unknown> | undefined;
        if (!on || typeof on['field'] !== 'string' || typeof on['equals'] !== 'string') {
          p.push(`${at}.on: needs "field" (path in the row) and "equals" (path in the joined data)`);
        }
      });
  }

  if (d['filter'] !== undefined) p.push(...validateCondition(d['filter'], 'filter'));

  const grouped = d['group'] !== undefined;
  if (grouped) {
    const g = d['group'] as Record<string, unknown> | null;
    if (!g || !Array.isArray(g['by']) || g['by'].length === 0 || g['by'].some((x) => typeof x !== 'string' || x === '')) {
      p.push('group.by: a list of one or more field paths');
    }
    if (g && g['minCount'] !== undefined && !(typeof g['minCount'] === 'number' && Number.isInteger(g['minCount']) && g['minCount'] >= 1)) {
      p.push('group.minCount: must be a whole number of at least 1');
    }
  }
  if (d['columns'] !== undefined && !Array.isArray(d['columns'])) p.push('columns: must be a list');
  else if (!grouped && (!Array.isArray(d['columns']) || d['columns'].length === 0)) p.push('columns: at least one column is required');
  else if (Array.isArray(d['columns']))
    d['columns'].forEach((c: Record<string, unknown>, i: number) => {
      if (typeof c !== 'object' || c === null || typeof c['field'] !== 'string' || c['field'] === '') {
        p.push(`columns[${i}].field: required`);
      }
      const fmt = c?.['format'];
      if (fmt !== undefined && !['text', 'date', 'datetime', 'daysAgo', 'boolean', 'list', 'count', 'number', 'json'].includes(fmt as string)) {
        p.push(`columns[${i}].format: unknown format "${String(fmt)}"`);
      }
    });

  if (d['sort'] !== undefined && (!Array.isArray(d['sort']) || d['sort'].some((s) => typeof s !== 'string'))) {
    p.push('sort: must be a list of field paths');
  }
  if (d['limit'] !== undefined && (typeof d['limit'] !== 'number' || d['limit'] < 1)) p.push('limit: must be a positive number');

  if (d['params'] !== undefined) {
    if (typeof d['params'] !== 'object' || d['params'] === null) p.push('params: must be an object');
    else
      for (const [k, v] of Object.entries(d['params'] as Record<string, Record<string, unknown>>)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) p.push(`params.${k}: invalid name`);
        if (!v || !['string', 'number', 'boolean', 'list'].includes(v['type'] as string)) {
          p.push(`params.${k}.type: must be string, number, boolean or list`);
        }
        if (v && v['pick'] !== undefined && !['sources', 'roles', 'accessProfiles', 'lifecycleStates'].includes(v['pick'] as string)) {
          p.push(`params.${k}.pick: must be sources, roles, accessProfiles or lifecycleStates`);
        }
        if (v && v['options'] !== undefined && !(Array.isArray(v['options']) && v['options'].length > 0 && v['options'].every((x) => typeof x === 'string'))) {
          p.push(`params.${k}.options: must be a list of texts`);
        }
      }
  }
  return p;
}

function validateSource(s: Record<string, unknown>, at: string, isFrom: boolean): string[] {
  const p: string[] = [];
  const name = s['dataset'];
  const ds = DATASETS[name as keyof typeof DATASETS];
  if (!ds) {
    p.push(`${at}.dataset: must be one of ${Object.keys(DATASETS).join(', ')}`);
    return p;
  }
  for (const key of ['query', 'filter']) {
    const v = s[key];
    if (v !== undefined && typeof v !== 'string' && !(Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string'))) {
      p.push(`${at}.${key}: must be text or a list of texts`);
    }
  }
  if (s['query'] !== undefined && ds.kind !== 'search') p.push(`${at}.query: only search-based datasets accept a search query; use "filter"`);
  if (s['filter'] !== undefined && ds.kind === 'search') p.push(`${at}.filter: search-based datasets take a "query", not an API filter`);
  if (isFrom && s['as'] !== undefined && (typeof s['as'] !== 'string' || s['as'] === '')) p.push(`${at}.as: must be a name`);
  return p;
}

/**
 * Resolves parameter values (defaults, types) and substitutes `${name}` placeholders.
 * A string that is exactly `${name}` becomes the parameter's value with its type
 * (so a list parameter can feed an `in` condition). Inside longer strings, lists
 * are joined with commas. `${name|q}` inserts a double-quoted, escaped value,
 * which is the safe choice inside API filters. `${name|list}` inserts a list as
 * `("a","b")` for an API filter's `in`, and `${name|or}` as `("a" OR "b")` for a
 * search query. `${daysAgo:N}` inserts the date N days before the run as
 * YYYY-MM-DD; N can also be the name of a number parameter.
 */
export function resolveParams(def: ReportDefinition, given: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [name, spec] of Object.entries(def.params ?? {})) {
    let v = given[name] ?? spec.default;
    if (v === undefined || v === '') {
      if (spec.required) problems.push(`${name}: required`);
      continue;
    }
    switch (spec.type) {
      case 'number':
        v = Number(v);
        if (Number.isNaN(v)) problems.push(`${name}: must be a number`);
        break;
      case 'boolean':
        v = v === true || v === 'true' || v === '1' || v === 'yes';
        break;
      case 'list':
        v = Array.isArray(v) ? v.map(String).filter((s) => s !== '') : String(v).split(',').map((s) => s.trim()).filter((s) => s !== '');
        if ((v as string[]).length === 0) {
          if (spec.required) problems.push(`${name}: required`);
          continue;
        }
        break;
      default:
        v = String(v);
    }
    if (spec.options) {
      const bad = (Array.isArray(v) ? v : [v]).filter((x) => !spec.options!.includes(String(x)));
      if (bad.length) problems.push(`${name}: must be one of ${spec.options.join(', ')}`);
    }
    out[name] = v;
  }
  for (const name of Object.keys(given)) {
    if (!def.params || !(name in def.params)) problems.push(`${name}: this report has no parameter with that name`);
  }
  if (problems.length > 0) throw new DefinitionError(`Invalid parameters for report "${def.id}"`, problems);
  return out;
}

const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:\|(q|list|or))?\}|\$\{daysAgo:(\d+|[A-Za-z_][A-Za-z0-9_]*)\}/g;
const WHOLE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;

export function applyParams<T>(value: T, params: Record<string, unknown>, now: Date = new Date()): T {
  const visit = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const whole = WHOLE.exec(v);
      if (whole) {
        if (!(whole[1]! in params)) throw new DefinitionError('Missing parameter', [`\${${whole[1]}} has no value`]);
        return params[whole[1]!];
      }
      return v.replace(PLACEHOLDER, (_m, name: string | undefined, mod: string | undefined, days: string | undefined) => {
        if (days !== undefined) {
          let n = Number(days);
          if (!/^\d+$/.test(days)) {
            if (!(days in params)) throw new DefinitionError('Missing parameter', [`\${daysAgo:${days}} has no value`]);
            n = Number(params[days]);
            if (!Number.isFinite(n)) throw new DefinitionError('Invalid parameter', [`${days}: must be a number`]);
          }
          return new Date(now.getTime() - n * 86_400_000).toISOString().slice(0, 10);
        }
        if (!(name! in params)) throw new DefinitionError('Missing parameter', [`\${${name}} has no value`]);
        const raw = params[name!];
        const items = (Array.isArray(raw) ? raw : [raw]).map(String);
        if (mod === 'list') return `(${items.map((x) => JSON.stringify(x)).join(',')})`;
        if (mod === 'or') return `(${items.map((x) => JSON.stringify(x)).join(' OR ')})`;
        const text = items.join(',');
        return mod === 'q' ? JSON.stringify(text) : text;
      });
    }
    if (Array.isArray(v)) return v.map(visit);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, visit(x)]));
    }
    return v;
  };
  return visit(value) as T;
}

/**
 * Optional filters: a comparison whose value is exactly `${name}` is dropped
 * when that parameter has no value, so one report can serve "all sources" and
 * "one source" alike. Groups that end up empty are dropped too.
 */
export function pruneUnsetParams(c: Condition | undefined, params: Record<string, unknown>): Condition | undefined {
  if (c === undefined) return undefined;
  if ('all' in c || 'any' in c) {
    const key = 'all' in c ? 'all' : 'any';
    const list = ((c as Record<string, Condition[]>)[key] ?? [])
      .map((x) => pruneUnsetParams(x, params))
      .filter((x): x is Condition => x !== undefined);
    if (list.length === 0) return undefined;
    return (key === 'all' ? { all: list } : { any: list }) as Condition;
  }
  if ('not' in c) {
    const inner = pruneUnsetParams(c.not, params);
    return inner === undefined ? undefined : { not: inner };
  }
  // A default rule that a choice replaces: gone as soon as that parameter has a value.
  if (typeof c.unless === 'string' && c.unless in params) return undefined;
  if (typeof c.value === 'string') {
    const m = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(c.value);
    if (m && !(m[1]! in params)) return undefined;
  }
  return c;
}

const PARAM_REF = /\$\{(?:daysAgo:)?([A-Za-z_][A-Za-z0-9_]*)(?:\|(?:q|list|or))?\}/g;

/**
 * Turns a query or filter given as a list into one string. Parts that refer to
 * an optional parameter without a value are left out, so `sourceName` can
 * narrow the request when it is given and be ignored when it is not.
 */
export function combineParts(v: string | string[] | undefined, joiner: ' and ' | ' AND ', params: Record<string, unknown>): string | undefined {
  if (v === undefined) return undefined;
  const parts = (Array.isArray(v) ? v : [v]).filter((part) => [...part.matchAll(PARAM_REF)].every((m) => m[1]! in params));
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : parts.map((x) => `(${x})`).join(joiner);
}
