/**
 * Runs a transform on real people, offline: reads a sample of identities and
 * their accounts (read-only), evaluates the transform locally for each, and
 * compares with the value ISC has now. With a transform taken from an identity
 * profile mapping, that comparison shows how faithful the offline engine is
 * ("matches ISC for 498 of 500 people").
 */
import { pageList, pageSearch, type Transport } from '../transport.js';
import { TransformEngine, type EvalResult, type LabAccount, type LabInput, type Value } from './transforms.js';

export interface Mapping {
  profileId: string;
  profile: string;
  attribute: string;
  transformDefinition: Record<string, unknown>;
  /** Short description: "reference Department Lookup ← Workday.DEPT". */
  summary: string;
}

/** The transform engine's input for one person from ISC search: identity attributes and accounts. */
export function identityInput(p: Record<string, unknown>, accounts: LabAccount[]): LabInput {
  const attrs = (p['attributes'] ?? {}) as Record<string, unknown>;
  return { identity: { uid: p['name'], email: p['email'], displayName: p['displayName'], ...attrs }, accounts };
}

/** Reads the accounts of up to 50 people per request, with their attributes. */
export async function accountsOf(t: Transport, ids: string[], onProgress?: (m: string) => void): Promise<Map<string, LabAccount[]>> {
  const accounts = new Map<string, LabAccount[]>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const filters = `identityId in (${chunk.map((x) => JSON.stringify(x)).join(',')})`;
    for await (const a of pageList(t, '/accounts/v1', { filters })) {
      const id = String(a['identityId'] ?? (a['identity'] as Record<string, unknown> | undefined)?.['id'] ?? '');
      if (!chunk.includes(id)) continue;
      const list = accounts.get(id) ?? [];
      list.push({ source: String(a['sourceName'] ?? (a['source'] as Record<string, unknown> | undefined)?.['name'] ?? ''), sourceId: String(a['sourceId'] ?? (a['source'] as Record<string, unknown> | undefined)?.['id'] ?? ''), nativeIdentity: a['nativeIdentity'] as string | undefined, name: a['name'] as string | undefined, created: a['created'] as string | undefined, attributes: (a['attributes'] ?? {}) as Record<string, unknown> });
      accounts.set(id, list);
    }
    onProgress?.(`Reading accounts... ${Math.min(i + 50, ids.length)} of ${ids.length} identities`);
  }
  return accounts;
}

export async function readTransforms(t: Transport): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const x of pageList(t, '/transforms/v1', {})) out.push(x);
  return out;
}

export async function readMappings(t: Transport): Promise<Mapping[]> {
  const out: Mapping[] = [];
  for await (const p of pageList(t, '/identity-profiles/v1', {})) {
    const cfg = (p['identityAttributeConfig'] ?? {}) as { attributeTransforms?: { identityAttributeName?: string; transformDefinition?: Record<string, unknown> }[] };
    for (const m of cfg.attributeTransforms ?? []) {
      if (!m.identityAttributeName || !m.transformDefinition) continue;
      out.push({ profileId: String(p['id']), profile: String(p['name'] ?? p['id']), attribute: m.identityAttributeName, transformDefinition: m.transformDefinition, summary: summarize(m.transformDefinition) });
    }
  }
  return out;
}
function summarize(d: Record<string, unknown>): string {
  const a = (d['attributes'] ?? {}) as Record<string, unknown>;
  const src = (x: Record<string, unknown>) => `${x['sourceName'] ?? x['applicationName'] ?? '?'}.${x['attributeName'] ?? '?'}`;
  if (d['type'] === 'accountAttribute') return `account attribute ${src(a)}`;
  if (d['type'] === 'reference') {
    const inp = a['input'] as Record<string, unknown> | undefined;
    return `transform "${a['id']}"${inp && inp['type'] === 'accountAttribute' ? ` on ${src((inp['attributes'] ?? {}) as Record<string, unknown>)}` : ''}`;
  }
  if (d['type'] === 'rule') return `rule "${a['name']}"`;
  return String(d['type']);
}

export interface PersonResult {
  person: string;
  id: string;
  current: Value | undefined;
  result: Value;
  status: EvalResult['status'];
  error?: string;
  same: boolean | null;
}

export interface PeopleRun {
  people: number;
  rows: PersonResult[];
  summary: { same: number; different: number; empty: number; errors: number; iscOnly: number; random: number };
  distinct: { value: string; people: number }[];
  assumptions: string[];
  attribute?: string;
  notes: string[];
}

const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
const norm = (v: unknown) => (empty(v) ? '' : Array.isArray(v) ? v.map(String).join('|') : String(v));

export async function runOnPeople(
  t: Transport,
  o: { transform: Record<string, unknown>; transforms: Record<string, unknown>[]; attribute?: string; implicit?: Record<string, unknown>; query?: string; count?: number; now?: Date; onProgress?: (m: string) => void },
): Promise<PeopleRun> {
  const count = Math.min(Math.max(o.count ?? 200, 1), 2000);
  const notes: string[] = [];
  o.onProgress?.('Reading identities...');
  const people: Record<string, unknown>[] = [];
  for await (const d of pageSearch(t, ['identities'], o.query?.trim() || '*', { includeNested: false, max: count, fields: ['id', 'name', 'displayName', 'email', 'attributes', 'manager'] })) {
    people.push(d);
    if (people.length >= count) break;
  }
  o.onProgress?.(`Reading the accounts of ${people.length} identities...`);
  const accounts = new Map<string, LabAccount[]>();
  for (let i = 0; i < people.length; i += 50) {
    const ids = people.slice(i, i + 50).map((p) => String(p['id']));
    const filters = `identityId in (${ids.map((x) => JSON.stringify(x)).join(',')})`;
    for await (const a of pageList(t, '/accounts/v1', { filters })) {
      const id = String(a['identityId'] ?? (a['identity'] as Record<string, unknown> | undefined)?.['id'] ?? '');
      if (!ids.includes(id)) continue;
      const list = accounts.get(id) ?? [];
      list.push({ source: String(a['sourceName'] ?? (a['source'] as Record<string, unknown> | undefined)?.['name'] ?? ''), sourceId: String(a['sourceId'] ?? (a['source'] as Record<string, unknown> | undefined)?.['id'] ?? ''), nativeIdentity: a['nativeIdentity'] as string | undefined, name: a['name'] as string | undefined, created: a['created'] as string | undefined, attributes: (a['attributes'] ?? {}) as Record<string, unknown> });
      accounts.set(id, list);
    }
    o.onProgress?.(`Reading accounts... ${Math.min(i + 50, people.length)} of ${people.length} identities`);
  }
  const engine = TransformEngine.fromList(o.transforms as never[], o.now);
  const rows: PersonResult[] = [];
  const assumptions = new Set<string>();
  o.onProgress?.('Evaluating...');
  for (const p of people) {
    const id = String(p['id']);
    const attrs = (p['attributes'] ?? {}) as Record<string, unknown>;
    const input: LabInput = identityInput(p, accounts.get(id) ?? []);
    if (o.implicit) {
      const imp = engine.run(o.implicit, input);
      input.implicit = imp.value;
    }
    const r = engine.run(o.transform, input);
    r.assumptions.forEach((x) => assumptions.add(x));
    const current = o.attribute ? ((attrs[o.attribute] ?? p[o.attribute]) as Value | undefined) : undefined;
    const comparable = o.attribute && (r.status === 'ok');
    rows.push({ person: String(p['displayName'] ?? p['name'] ?? id), id, current, result: r.value, status: r.status, error: r.error, same: comparable ? norm(r.value) === norm(current) : null });
  }
  const dist = new Map<string, number>();
  for (const r of rows) if (r.status === 'ok' || r.status === 'random') dist.set(norm(r.result) || '(empty)', (dist.get(norm(r.result) || '(empty)') ?? 0) + 1);
  if (o.attribute && people.length && people.every((p) => ((p['attributes'] ?? {}) as Record<string, unknown>)[o.attribute!] === undefined && p[o.attribute!] === undefined)) notes.push(`No one in the sample has the identity attribute "${o.attribute}" in search; check its system name.`);
  return {
    people: rows.length,
    rows: rows.sort((a, b) => Number(a.same === true) - Number(b.same === true) || a.person.localeCompare(b.person)),
    summary: {
      same: rows.filter((r) => r.same === true).length,
      different: rows.filter((r) => r.same === false).length,
      empty: rows.filter((r) => r.status === 'ok' && empty(r.result)).length,
      errors: rows.filter((r) => r.status === 'error').length,
      iscOnly: rows.filter((r) => r.status === 'isc-only').length,
      random: rows.filter((r) => r.status === 'random').length,
    },
    distinct: [...dist.entries()].map(([value, n]) => ({ value, people: n })).sort((a, b) => b.people - a.people).slice(0, 50),
    assumptions: [...assumptions],
    attribute: o.attribute,
    notes,
  };
}
