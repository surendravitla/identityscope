/**
 * Finds calls to ISC APIs in text (workflow definitions, scripts) and says which of them
 * SailPoint's specification marks as deprecated. Read-only; nothing is sent anywhere.
 */
import { DEPRECATED, DEPRECATED_AS_OF } from './deprecated-list.js';
import { pageList, type Transport } from './transport.js';

export { DEPRECATED_AS_OF };

export interface ApiCall {
  /** As written, without the host. */
  path: string;
  method?: string;
  status: 'deprecated' | 'legacy' | 'current';
  note: string;
}

const shape = (p: string) =>
  p
    .split('?')[0]!
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => (/^\{.*\}$|^\$|\{\{|^:|^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f-]{27}$|^\d+$|^<.*>$/i.test(seg) ? '{}' : seg))
    .join('/');

const BY_SHAPE = new Map<string, string[]>();
for (const [p, methods] of Object.entries(DEPRECATED)) BY_SHAPE.set(shape(p), methods);

/** Is this path (with its version prefix, e.g. /beta/..., or /name/v1/...) deprecated? */
export function deprecatedStatus(path: string, method?: string): Pick<ApiCall, 'status' | 'note'> {
  if (/^\/(cc\/api|v2)\//i.test(path)) return { status: 'legacy', note: 'A legacy CC or V2 API. SailPoint announced the decommissioning of these; move to a current API.' };
  const methods = BY_SHAPE.get(shape(path));
  if (!methods) return { status: 'current', note: 'Not marked deprecated in the specification' };
  if (method && !methods.includes(method.toUpperCase())) return { status: 'current', note: `Only ${methods.join(', ')} on this path ${methods.length === 1 ? 'is' : 'are'} deprecated` };
  return { status: 'deprecated', note: method ? `${method.toUpperCase()} on this path is marked deprecated` : `Marked deprecated for ${methods.join(', ')}` };
}

const CALL = /(?:\b(GET|POST|PUT|PATCH|DELETE)\b[^\n]{0,40}?)?(?:https?:\/\/[A-Za-z0-9.{}$_-]+)?(\/(?:v3|beta|v20\d\d|v2|cc\/api)\/[A-Za-z0-9_\-/{}$:.<>]+|\/[a-z][a-z0-9-]+\/v\d+(?:\/[A-Za-z0-9_\-/{}$:.<>]*)?)/g;

/** Every ISC API path found in a piece of text, each once. */
export function findApiCalls(text: string): ApiCall[] {
  const seen = new Map<string, ApiCall>();
  for (const m of text.matchAll(CALL)) {
    const path = m[2]!.replace(/[.,;'")\]]+$/, '');
    if (path.split('/').length < 3) continue;
    const method = m[1];
    const key = `${method ?? ''} ${shape(path)}`;
    if (!seen.has(key)) seen.set(key, { path, method, ...deprecatedStatus(path, method) });
  }
  return [...seen.values()];
}

export interface ApiFinding {
  where: string;
  kind: 'Workflow' | 'File' | 'IdentityScope';
  path: string;
  method?: string;
  status: ApiCall['status'];
  note: string;
}

/** Workflows whose steps call ISC APIs, with the deprecated ones marked. */
export async function scanWorkflows(t: Transport, onProgress?: (m: string) => void): Promise<{ findings: ApiFinding[]; workflows: number; withCalls: number }> {
  onProgress?.('Reading workflows...');
  const findings: ApiFinding[] = [];
  let workflows = 0;
  let withCalls = 0;
  for await (const w of pageList(t, '/workflows/v1', {})) {
    workflows++;
    const calls = findApiCalls(JSON.stringify(w['definition'] ?? {}));
    if (calls.length) withCalls++;
    for (const c of calls) findings.push({ where: String(w['name'] ?? w['id']), kind: 'Workflow', ...c });
  }
  return { findings, workflows, withCalls };
}
