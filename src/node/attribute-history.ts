/**
 * Attribute change history, kept on this computer.
 *
 * ISC keeps attribute history only with Identity History (a separate
 * license), so IdentityScope remembers the values of the chosen attributes
 * at each look and records what changed since the previous look. Owner-only
 * files under <home>/attribute-history/, one per tenant. Values of the chosen
 * attributes only; nothing else about people is kept.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageSearch, type Transport } from '../core/transport.js';

export interface AttrChange {
  at: string;
  person: string;
  personId: string;
  attribute: string;
  from: string;
  to: string;
}

interface Store {
  version: 1;
  attributes: string[];
  takenAt?: string;
  values: Record<string, Record<string, string>>;
  names: Record<string, string>;
  changes: AttrChange[];
}

const MAX_CHANGES = 50_000;
const fileOf = (home: string, tenant: string) => join(home, 'attribute-history', `${tenant.replace(/[^A-Za-z0-9.-]/g, '_')}.json`);

function load(home: string, tenant: string): Store | undefined {
  const f = fileOf(home, tenant);
  if (!existsSync(f)) return undefined;
  try {
    const s = JSON.parse(readFileSync(f, 'utf8')) as Store;
    return s.version === 1 ? s : undefined;
  } catch {
    return undefined;
  }
}

function save(home: string, tenant: string, s: Store): void {
  const f = fileOf(home, tenant);
  mkdirSync(join(home, 'attribute-history'), { recursive: true, mode: 0o700 });
  writeFileSync(`${f}.tmp`, JSON.stringify(s), { mode: 0o600 });
  renameSync(`${f}.tmp`, f);
  try {
    chmodSync(f, 0o600);
  } catch {
    /* Windows */
  }
}

const valueOf = (d: Record<string, unknown>, attr: string): string => {
  if (attr === 'manager') {
    const m = (d['manager'] ?? {}) as Record<string, unknown>;
    return String(m['displayName'] ?? m['name'] ?? '');
  }
  const v = ((d['attributes'] ?? {}) as Record<string, unknown>)[attr];
  return v === null || v === undefined ? '' : Array.isArray(v) ? v.join('|') : String(v);
};

export async function attributeChanges(
  t: Transport,
  home: string,
  tenant: string,
  o: { attributes: string[]; now?: Date; onProgress?: (m: string) => void },
): Promise<{ firstLook: boolean; previousLook?: string; attributes: string[]; changes: AttrChange[]; newChanges: number; people: number; notes: string[] }> {
  const now = (o.now ?? new Date()).toISOString();
  const attributes = [...new Set(o.attributes.map((a) => a.trim()).filter(Boolean))].slice(0, 10);
  const prev = load(home, tenant);
  const sameSet = prev && attributes.every((a) => prev.attributes.includes(a));
  const values: Store['values'] = {};
  const names: Store['names'] = {};
  o.onProgress?.('Reading the attributes of every identity...');
  let n = 0;
  for await (const d of pageSearch(t, ['identities'], '*', { fields: ['id', 'displayName', 'name', 'attributes', 'manager'], max: 1_000_000 })) {
    const id = String(d['id']);
    names[id] = String(d['displayName'] ?? d['name'] ?? id);
    values[id] = Object.fromEntries(attributes.map((a) => [a, valueOf(d, a)]));
    if (++n % 10_000 === 0) o.onProgress?.(`Reading the attributes of every identity... ${n.toLocaleString('en-US')}`);
  }
  const fresh: AttrChange[] = [];
  if (prev && sameSet) {
    for (const [id, now1] of Object.entries(values)) {
      const before = prev.values[id];
      if (!before) continue;
      for (const a of attributes) {
        if (a in before && before[a] !== now1[a]) fresh.push({ at: now, person: names[id]!, personId: id, attribute: a, from: before[a]!, to: now1[a]! });
      }
    }
  }
  const changes = [...fresh, ...(sameSet ? prev!.changes : [])].slice(0, MAX_CHANGES);
  save(home, tenant, { version: 1, attributes, takenAt: now, values, names, changes });
  const notes = [
    'ISC does not keep attribute history without the Identity History add-on, so IdentityScope remembers the values at each look on this computer and lists what changed between looks. Look regularly (or schedule it) to keep the history close to real time.',
  ];
  if (!prev) notes.unshift('First look: the values were recorded. Changes show from the next look on.');
  else if (!sameSet) notes.unshift('The attributes changed since the last look, so history starts again from now.');
  return { firstLook: !prev || !sameSet, previousLook: sameSet ? prev!.takenAt : undefined, attributes, changes, newChanges: fresh.length, people: n, notes };
}
