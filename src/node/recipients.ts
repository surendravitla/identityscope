import type { Transport } from '../core/transport.js';

/**
 * Report files contain identity data, so they only go to people who are
 * active identities in the same ISC tenant. Each address must belong to an
 * identity whose email matches exactly and that is not inactive or in a
 * leaver lifecycle state. Shared mailboxes and distribution lists are not
 * identities; they must be allowed explicitly, address by address.
 */

export const LEAVER_STATES = ['inactive', 'terminated', 'disabled', 'deleted', 'leaver'];

export interface RecipientCheck {
  email: string;
  ok: boolean;
  reason?: string;
  /** Display name of the matching identity (only returned to the signed-in screen user). */
  identity?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeQuery(v: string): string {
  return v.replace(/[\\"]/g, '\\$&');
}

export async function checkRecipients(t: Transport, emails: string[], allowUnverified: string[] = []): Promise<RecipientCheck[]> {
  const allowed = new Set(allowUnverified.map((x) => x.toLowerCase()));
  const out: RecipientCheck[] = [];
  for (const raw of emails) {
    const email = raw.trim();
    if (!EMAIL.test(email)) {
      out.push({ email, ok: false, reason: 'not a valid email address' });
      continue;
    }
    const res = await t.request({
      method: 'POST',
      path: '/search/v1',
      query: { limit: 5 },
      body: { indices: ['identities'], query: { query: `email:"${escapeQuery(email)}"` }, includeNested: false },
    });
    const docs = (Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[];
    const matches = docs.filter((d) => typeof d['email'] === 'string' && (d['email'] as string).toLowerCase() === email.toLowerCase());
    if (matches.length === 0) {
      // Only an address that belongs to no identity can be allowed as a shared mailbox or list;
      // an allowed address can never let a person who has left keep receiving reports.
      if (allowed.has(email.toLowerCase())) out.push({ email, ok: true, reason: 'allowed as a shared mailbox or list' });
      else out.push({ email, ok: false, reason: 'no identity in ISC has this email' });
      continue;
    }
    const active = matches.find((d) => {
      const state = String((d['attributes'] as Record<string, unknown> | undefined)?.['cloudLifecycleState'] ?? '').toLowerCase();
      return d['inactive'] !== true && !LEAVER_STATES.includes(state);
    });
    if (!active) {
      out.push({ email, ok: false, reason: 'the identity with this email is inactive or has left' });
      continue;
    }
    out.push({ email, ok: true, identity: String(active['displayName'] ?? active['name'] ?? '') });
  }
  return out;
}
