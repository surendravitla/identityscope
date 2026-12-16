/**
 * Why ISC refused a call, in words a person can act on. SailPoint changes limits and switches
 * features off per tenant, sometimes without notice, so the same call can be refused on one
 * tenant and work on the next. Nothing here is specific to one call.
 */

export type RefusalKind = 'limited' | 'switched-off' | 'refused' | 'gone' | 'rejected' | 'too-large' | 'server' | 'sign-in' | 'other';

/** Wording ISC uses when SailPoint has switched a feature off for a tenant. */
const SWITCHED_OFF = /disabled for (your|this) tenant|has been disabled|is disabled|not enabled for|re-?enable|contact (sailpoint )?support|temporarily (blocked|paused|unavailable|disabled)/i;

export function refusalKind(status: number, detail = ''): RefusalKind {
  if (status === 429) return 'limited';
  if (status === 401) return 'sign-in';
  if (status === 403) return SWITCHED_OFF.test(detail) ? 'switched-off' : 'refused';
  if (status === 404 || status === 410) return 'gone';
  if (status === 413) return 'too-large';
  if (status === 400 || status === 422) return 'rejected';
  if (status >= 500) return 'server';
  return 'other';
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m === 1 ? 'a minute' : m < 90 ? `${m} minutes` : `${Math.round(m / 60)} hours`;
}

/** One or two sentences to follow the technical line. Empty when there is nothing useful to add. */
export function refusalAdvice(kind: RefusalKind, retryAfterSeconds?: number): string {
  switch (kind) {
    case 'limited':
      return `ISC is limiting this read for your tenant. SailPoint sets these limits and can change them.${retryAfterSeconds && retryAfterSeconds > 0 ? ` It asked to wait about ${minutes(retryAfterSeconds)}; try again after that.` : ' Try again in a few minutes.'}`;
    case 'switched-off':
      return 'SailPoint has switched this off for the tenant. SailPoint support can switch it back on.';
    case 'refused':
      return 'The credential lacks permission for this data (see the permissions table in the README), or SailPoint has switched the feature off for this tenant.';
    case 'gone':
      return 'ISC found nothing at this address. If this used to work, SailPoint may have moved or removed the call.';
    case 'rejected':
      return 'ISC did not accept the request. If this used to work, SailPoint may have changed what the call accepts.';
    case 'server':
      return 'ISC had a problem answering. Try again in a few minutes.';
    default:
      return '';
  }
}

/** A short form for lists such as the health check: "refused (403)". */
export function refusalLabel(kind: RefusalKind, status: number): string {
  const word: Record<RefusalKind, string> = {
    limited: 'limited',
    'switched-off': 'switched off for the tenant',
    refused: 'no permission, or switched off for the tenant',
    gone: 'not offered',
    rejected: 'request not accepted',
    'too-large': 'answer too large',
    server: 'ISC had a problem',
    'sign-in': 'sign-in refused',
    other: 'refused',
  };
  return `${word[kind]} (HTTP ${status})`;
}
