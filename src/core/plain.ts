/**
 * Why ISC did not answer, in words for the person at the screen. The technical text of an error
 * (method, path, status) belongs in the log and the support file, not in a note on a page.
 */
export function plainReason(e: unknown): string {
  const status = (e as { status?: number } | undefined)?.status;
  if (status === 401) return 'the sign-in has expired';
  if (status === 403) return 'no permission';
  if (status === 404) return 'this tenant does not have it';
  if (status === 429) return 'ISC is limiting requests right now, try again in a minute';
  if (status === 400) return 'ISC did not accept the request';
  if (typeof status === 'number' && status >= 500) return 'ISC had a problem answering, try again later';
  const text = String((e as Error | undefined)?.message ?? e ?? '');
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network|timed? ?out/i.test(text)) return 'ISC could not be reached';
  return 'ISC did not answer as expected';
}
