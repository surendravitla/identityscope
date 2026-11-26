/**
 * Cloud rule code, for comparing tenants. ISC has no plain read for cloud
 * rules; the only way is an SP-Config export job of type RULE. This starts
 * that one job (only when the user turned the option on), waits for it and
 * reads the result. The job reads configuration and changes none of it.
 */
import type { Transport } from './transport.js';

export interface CloudRule {
  type?: unknown;
  description?: unknown;
  signature?: unknown;
  attributes?: unknown;
  script?: unknown;
}

const DONE = /^(COMPLETE|COMPLETED)$/i;
const FAILED = /FAIL|CANCEL|EXPIRE|ERROR/i;

export async function exportCloudRules(
  t: Transport,
  o: { onProgress?: (m: string) => void; pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Map<string, CloudRule>> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = o.pollMs ?? 2000;
  const deadline = Date.now() + (o.timeoutMs ?? 5 * 60_000);
  o.onProgress?.('Starting the cloud rule export...');
  let start;
  try {
    start = await t.request({ method: 'POST', path: '/sp-config/v1/export', body: { description: 'IdentityScope: compare cloud rules (reads only)', includeTypes: ['RULE'] }, exportJob: true });
  } catch (e) {
    if ((e as { status?: number }).status === 403) throw new Error('This API client may not start an SP-Config export: it needs the sp:config:read or sp:config:manage scope.');
    throw e;
  }
  const jobId = String((start.data as Record<string, unknown>)?.['jobId'] ?? '');
  if (!/^[A-Za-z0-9-]+$/.test(jobId)) throw new Error('ISC did not return an export job ID.');
  for (;;) {
    const st = (await t.request({ method: 'GET', path: `/sp-config/v1/export/${jobId}` })).data as Record<string, unknown>;
    const status = String(st?.['status'] ?? '');
    if (DONE.test(status)) break;
    if (FAILED.test(status)) throw new Error(`The cloud rule export ${status.toLowerCase()}${st['message'] ? `: ${st['message']}` : ''}.`);
    if (Date.now() > deadline) throw new Error('The cloud rule export did not finish within 5 minutes.');
    o.onProgress?.(`Waiting for the cloud rule export (${status.toLowerCase() || 'started'})...`);
    await sleep(pollMs);
  }
  const doc = (await t.request({ method: 'GET', path: `/sp-config/v1/export/${jobId}/download` })).data as Record<string, unknown>;
  const out = new Map<string, CloudRule>();
  for (const x of Array.isArray(doc?.['objects']) ? (doc['objects'] as Record<string, unknown>[]) : []) {
    const self = (x['self'] ?? {}) as Record<string, unknown>;
    if (String(self['type']).toUpperCase() !== 'RULE') continue;
    const r = (x['object'] ?? {}) as Record<string, unknown>;
    // jwsHeader and jwsSignature are signatures of the tenant's copy, not part of the rule's content.
    out.set(String(r['name'] ?? self['name']), { type: r['type'], description: r['description'], signature: r['signature'], attributes: r['attributes'], script: (r['sourceCode'] as Record<string, unknown> | undefined)?.['script'] });
  }
  return out;
}
