/**
 * The accounts behind one number of the accounts-per-source report: the accounts of a source,
 * narrowed to linked or not linked to an identity, and to active or disabled.
 *
 * "uncorrelated" is a filter ISC documents for the account list. "disabled" is not, so the
 * accounts are read with the documented filters and the rest is checked here.
 */
import { pageList, type Transport } from './transport.js';

export interface AccountBehind {
  account: string;
  nativeIdentity?: string;
  identity?: string;
  disabled: boolean;
  uncorrelated: boolean;
  hasAccess: boolean | null;
  created?: string;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function accountsBehind(
  t: Transport,
  o: { sourceId: string; uncorrelated?: boolean; disabled?: boolean; max?: number; onProgress?: (m: string) => void },
): Promise<{ source: string; what: string; rows: AccountBehind[]; read: number; notes: string[] }> {
  const max = o.max ?? 200_000;
  const filters = [`sourceId eq ${JSON.stringify(o.sourceId)}`];
  if (o.uncorrelated !== undefined) filters.push(`uncorrelated eq ${o.uncorrelated}`);
  const rows: AccountBehind[] = [];
  let source = o.sourceId;
  let read = 0;
  for await (const a of pageList(t, '/accounts/v1', { filters: filters.join(' and ') }, { max: 1_000_000 })) {
    read++;
    if (read % 5000 === 0) o.onProgress?.(`Reading accounts... ${read.toLocaleString('en-US')}`);
    source = str(a['sourceName']) ?? str(obj(a['source'])['name']) ?? source;
    const disabled = a['disabled'] === true;
    const uncorrelated = a['uncorrelated'] === true;
    if (o.disabled !== undefined && disabled !== o.disabled) continue;
    if (o.uncorrelated !== undefined && uncorrelated !== o.uncorrelated) continue;
    if (rows.length >= max) continue;
    rows.push({ account: String(a['name'] ?? a['nativeIdentity'] ?? a['id']), nativeIdentity: str(a['nativeIdentity']), identity: str(obj(a['identity'])['name']), disabled, uncorrelated, hasAccess: typeof a['hasEntitlements'] === 'boolean' ? (a['hasEntitlements'] as boolean) : null, created: str(a['created']) });
  }
  const parts = [o.uncorrelated === true ? 'uncorrelated' : o.uncorrelated === false ? 'correlated' : '', o.disabled === true ? 'disabled' : o.disabled === false ? 'active' : ''].filter(Boolean);
  rows.sort((x, y) => x.account.localeCompare(y.account));
  const notes: string[] = [];
  if (rows.length >= max) notes.push(`The first ${max.toLocaleString('en-US')} are listed.`);
  return { source, what: parts.length ? `${parts.join(' and ')} accounts` : 'all accounts', rows, read, notes };
}
