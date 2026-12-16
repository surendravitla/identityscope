import { HttpError, deprecatedSeen, limitedSeen, sunsetSeen } from '../core/http-transport.js';
import { refusalLabel } from '../core/refusal.js';
import { ownTokenExpiry } from '../core/credentials.js';
import type { Transport } from '../core/transport.js';

/**
 * One-command health check of a tenant connection and of the data the reports
 * rely on. The summary contains counts, field names and status values only,
 * never names, emails or IDs, so it can be shared safely when asking for help.
 */

interface Line {
  level: 'ok' | 'warn' | 'fail' | 'info';
  text: string;
}

async function total(t: Transport, req: Parameters<Transport['request']>[0]): Promise<number | null> {
  const res = await t.request(req);
  const n = Number(res.headers['x-total-count']);
  if (Number.isFinite(n)) return n;
  return Array.isArray(res.data) ? res.data.length : null;
}

const searchCount = (t: Transport, index: string, query: string) =>
  total(t, { method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query }, includeNested: false } });

function describe(e: unknown): string {
  if (e instanceof HttpError) return `${refusalLabel(e.kind, e.status)}${e.detail ? `, ISC says: ${e.detail.slice(0, 160)}` : ''}`;
  return (e as Error).message;
}

function fmt(n: number | null | undefined): string {
  return n === null || n === undefined ? 'unknown' : n.toLocaleString('en-US');
}

function tally(values: unknown[]): string {
  const counts = new Map<string, number>();
  for (const v of values) {
    const k = v === undefined || v === null || v === '' ? '(empty)' : String(v);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k} ${n}`)
    .join(', ');
}

export async function runDoctor(t: Transport, version: string, clientId?: string): Promise<string> {
  const lines: Line[] = [];
  const add = (level: Line['level'], text: string) => lines.push({ level, text });

  // 1. Sign-in and permissions, one small call per API.
  const probes: [string, Parameters<Transport['request']>[0]][] = [
    ['Search (identities, roles, access profiles, events)', { method: 'POST', path: '/search/v1', query: { limit: 1 }, body: { indices: ['identities'], query: { query: '*' } } }],
    ['Sources', { method: 'GET', path: '/sources/v1', query: { limit: 1 } }],
    ['Accounts', { method: 'GET', path: '/accounts/v1', query: { limit: 1 } }],
    ['Entitlements', { method: 'GET', path: '/entitlements/v1', query: { limit: 1 } }],
    ['Certification campaigns', { method: 'GET', path: '/campaigns/v1', query: { limit: 1 } }],
    ['Access request status', { method: 'GET', path: '/access-request-status/v1', query: { limit: 1 } }],
    ['Roles', { method: 'GET', path: '/roles/v1', query: { limit: 1 } }],
    ['Access profiles', { method: 'GET', path: '/access-profiles/v1', query: { limit: 1 } }],
    ['Identity profiles', { method: 'GET', path: '/identity-profiles/v1', query: { limit: 1 } }],
    ['Workflows', { method: 'GET', path: '/workflows/v1', query: { limit: 1 } }],
    ['Transforms', { method: 'GET', path: '/transforms/v1', query: { limit: 1 } }],
    ['Connector rules', { method: 'GET', path: '/connector-rules/v1', query: { limit: 1 } }],
  ];
  let signedIn = false;
  for (const [name, req] of probes) {
    try {
      await t.request(req);
      signedIn = true;
      add('ok', `Access: ${name}`);
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        add('fail', 'Sign-in failed: check ISC_BASE_URL, ISC_CLIENT_ID and ISC_CLIENT_SECRET.');
        return render(lines, version, t.label);
      }
      if (!(e instanceof HttpError)) {
        add('fail', `Cannot reach the tenant: ${describe(e)}`);
        return render(lines, version, t.label);
      }
      add('warn', `Access: ${name}: ${describe(e)}. Reports that use it will fail.`);
    }
  }
  if (!signedIn) return render(lines, version, t.label);

  // When the token in use expires (needs sp:my-personal-access-tokens:read; skipped quietly otherwise).
  let ownerId: string | undefined;
  if (clientId) {
    try {
      const mine = await ownTokenExpiry(t, clientId);
      ownerId = mine?.ownerId;
      if (mine) {
        const d = mine.daysToExpiry;
        if (mine.expires === null) add('info', 'Token in use: never expires.');
        else if (d !== null && d < 0) add('fail', `Token in use: expired ${-d} days ago (${mine.expires.slice(0, 10)}).`);
        else add(d !== null && d <= 14 ? 'warn' : 'ok', `Token in use: expires ${mine.expires.slice(0, 10)} (in ${d} day${d === 1 ? '' : 's'}). Scheduled reports stop when it expires.`);
      } else add('info', 'Token in use: expiry not known (an API client, or no right to read your own tokens: sp:my-personal-access-tokens:read).');
    } catch {
      add('info', 'Token in use: expiry not known (no right to read your own tokens: sp:my-personal-access-tokens:read).');
    }
  }

  // 2. Totals.
  const counts: [string, () => Promise<number | null>][] = [
    ['Identities', () => searchCount(t, 'identities', '*')],
    ['Inactive identities', () => searchCount(t, 'identities', 'inactive:true')],
    ['Accounts', () => total(t, { method: 'GET', path: '/accounts/v1', query: { limit: 1, count: true } })],
    ['Uncorrelated accounts', () => total(t, { method: 'GET', path: '/accounts/v1', query: { limit: 1, count: true, filters: 'uncorrelated eq true' } })],
    ['Entitlements', () => searchCount(t, 'entitlements', '*')],
    ['Privileged entitlements', () => searchCount(t, 'entitlements', 'privileged:true')],
    ['Roles', () => searchCount(t, 'roles', '*')],
    ['Access profiles', () => searchCount(t, 'accessprofiles', '*')],
  ];
  for (const [name, fn] of counts) {
    try {
      add('info', `${name}: ${fmt(await fn())}`);
    } catch (e) {
      add('warn', `${name}: ${describe(e)}`);
    }
  }

  // What the sign-in can see. A list can come back shorter without any error when the sign-in's
  // user level is too low or segments hide objects, and a report built on it would look complete.
  if (ownerId && /^[A-Za-z0-9-]+$/.test(ownerId)) {
    try {
      const res = await t.request({
        method: 'POST',
        path: '/search/v1',
        query: { limit: 1 },
        body: { indices: ['identities'], query: { query: `id:"${ownerId}"` }, includeNested: true, queryResultFilter: { includes: ['id', 'access.type', 'access.value', 'access.name', 'access.source.name'] } },
      });
      const doc = Array.isArray(res.data) ? (res.data[0] as Record<string, unknown> | undefined) : undefined;
      const access = doc && Array.isArray(doc['access']) ? (doc['access'] as Record<string, unknown>[]) : [];
      const levels = [
        ...new Set(
          access
            .filter((a) => String(a['type'] ?? '').toUpperCase() === 'ENTITLEMENT' && (a['source'] as Record<string, unknown> | undefined)?.['name'] === 'IdentityNow')
            .map((a) => String(a['value'] ?? a['name'] ?? '?')),
        ),
      ].sort();
      if (!doc) add('info', 'User level of the token owner: not known (the owner was not found by search).');
      else if (levels.includes('ORG_ADMIN')) add('ok', 'User level of the token owner: org admin. Lists are not cut short by the user level.');
      else add('warn', `User level of the token owner: ${levels.join(', ') || 'none'}, not org admin. ISC may return only part of some lists to this sign-in, without an error, so reports can be incomplete.`);
    } catch (e) {
      add('info', `User level of the token owner: not known (${describe(e)}).`);
    }
  } else add('info', 'User level of the sign-in: not known (an API client, or a sign-in session). If it is not an org admin, some lists can come back incomplete.');
  for (const [name, path, index] of [
    ['Roles', '/roles/v1', 'roles'],
    ['Access profiles', '/access-profiles/v1', 'accessprofiles'],
  ] as const) {
    try {
      // Only the count headers are compared: without one there is nothing to compare.
      const counted = (h: Record<string, string>) => (h['x-total-count'] === undefined || !Number.isFinite(Number(h['x-total-count'])) ? null : Number(h['x-total-count']));
      const listed = counted((await t.request({ method: 'GET', path, query: { limit: 1, count: true } })).headers);
      const searched = counted((await t.request({ method: 'POST', path: '/search/v1', query: { limit: 1, count: true }, body: { indices: [index], query: { query: '*' }, includeNested: false } })).headers);
      if (listed === null || searched === null) continue;
      const apart = Math.abs(listed - searched);
      if (apart > Math.max(2, Math.round(Math.max(listed, searched) * 0.01))) {
        add('warn', `What the sign-in sees: the ${name.toLowerCase()} list has ${fmt(listed)} and search counts ${fmt(searched)}. The sign-in may not see every one (user level or segments), or the search index is behind. Reports on ${name.toLowerCase()} may be incomplete.`);
      } else add('ok', `What the sign-in sees: the ${name.toLowerCase()} list and search agree (${fmt(listed)}).`);
    } catch {
      /* already reported under Access above */
    }
  }
  const proxy = process.env['HTTPS_PROXY'] ?? process.env['https_proxy'];
  if (proxy && process.env['NODE_USE_ENV_PROXY'] !== '1') {
    add('warn', 'A proxy is set for this computer (HTTPS_PROXY) but this program was started without NODE_USE_ENV_PROXY=1, so it does not use it. See "Behind a proxy" in the README.');
  }

  // 3. Sources: health status and owners.
  try {
    const res = await t.request({ method: 'GET', path: '/sources/v1', query: { limit: 250 } });
    const sources = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    const noOwner = sources.filter((s) => !s['owner']).length;
    add('info', `Sources: ${sources.length}${sources.length === 250 ? '+' : ''}, without owner: ${noOwner}`);
    add('info', `Source status: ${tally(sources.map((s) => s['status']))}`);
    add('info', `Source healthy flag: ${tally(sources.map((s) => s['healthy']))}`);
  } catch (e) {
    add('warn', `Sources: ${describe(e)}`);
  }

  // 4. What identity records look like (first 200): shapes, not values.
  try {
    const res = await t.request({
      method: 'POST',
      path: '/search/v1',
      query: { limit: 200 },
      body: { indices: ['identities'], query: { query: '*' }, includeNested: true, sort: ['id'] },
    });
    const docs = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    const pct = (n: number) => (docs.length ? `${Math.round((n / docs.length) * 100)}%` : 'n/a');
    const withAccess = docs.filter((d) => Array.isArray(d['access']) && (d['access'] as unknown[]).length > 0).length;
    const withAccounts = docs.filter((d) => Array.isArray(d['accounts']) && (d['accounts'] as unknown[]).length > 0).length;
    const access = docs.flatMap((d) => (Array.isArray(d['access']) ? (d['access'] as Record<string, unknown>[]) : []));
    const ents = access.filter((a) => a['type'] === 'ENTITLEMENT');
    add('info', `Sample: ${docs.length} identities; with access items ${pct(withAccess)}, with accounts ${pct(withAccounts)}, with manager ${pct(docs.filter((d) => d['manager']).length)}`);
    add('info', `Access item types: ${tally(access.map((a) => a['type'])) || 'none'}`);
    add('info', `Entitlement items: ${ents.length}; with a "privileged" field: ${ents.filter((a) => 'privileged' in a).length}; privileged = true: ${ents.filter((a) => a['privileged'] === true).length}`);
    add('info', `Access item fields: ${[...new Set(access.flatMap((a) => Object.keys(a)))].sort().join(', ') || 'none'}`);
    add('info', `Lifecycle states: ${tally(docs.map((d) => (d['attributes'] as Record<string, unknown> | undefined)?.['cloudLifecycleState']))}`);
    add('info', `inactive flag: ${tally(docs.map((d) => d['inactive']))}`);
    add('info', `Identity attribute names: ${[...new Set(docs.flatMap((d) => Object.keys((d['attributes'] as object) ?? {})))].sort().join(', ')}`);
  } catch (e) {
    add('warn', `Identity sample: ${describe(e)}`);
  }

  // 5. What ISC said about the calls made since the program started. Nothing is kept between starts.
  if (limitedSeen.size) {
    const calls = [...limitedSeen.entries()].sort((a, b) => b[1] - a[1]);
    add('warn', `ISC limited requests since the program started: ${calls.map(([c, n]) => `${c} (${n})`).join(', ')}. Reports wait and carry on; they take longer.`);
  } else add('ok', 'ISC has not limited any request since the program started.');
  if (deprecatedSeen.size) {
    add('warn', `ISC marks these calls as deprecated: ${[...deprecatedSeen].sort().map((c) => (sunsetSeen.has(c) ? `${c} (ends ${sunsetSeen.get(c)})` : c)).join(', ')}. They still work; a later IdentityScope version has to move off them.`);
  }
  return render(lines, version, t.label);
}

function render(lines: Line[], version: string, tenant?: string): string {
  const mark = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL', info: '    ' } as const;
  return [
    `identityscope ${version} doctor${tenant ? ` - ${tenant}` : ''} - ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    'Counts, field names and status values only; safe to share.',
    '',
    ...lines.map((l) => `${mark[l.level]} ${l.text}`),
    '',
  ].join('\n');
}
