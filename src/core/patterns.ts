/**
 * Turns an error message into its "cause": the same text with names, emails,
 * IDs, numbers and quoted values replaced, so that 200 errors about 200 people
 * collapse into the few problems behind them.
 */
export function errorPattern(message: unknown): string {
  const text = typeof message === 'string' ? message : JSON.stringify(message ?? '');
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/\b(?:(?:CN|OU|DC|UID|O)=[^,=]+?,\s*)*(?:CN|OU|DC|UID|O)=[^,\s;'")\]]+/gi, '<dn>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{24,40}\b/gi, '<id>')
    .replace(/'[^'\n]{0,200}'|"[^"\n]{0,200}"|\[[^\]\n]{0,200}\]/g, '<value>')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b/g, '<time>')
    .replace(/\b\d+(?:\.\d+)*\b/g, '<n>')
    .replace(/(<(?:dn|value|id|email|n|time)>)(?:[\s,;]*\1)+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Error items of an account activity: each message with its cause pattern. */
export function errorItems(errors: unknown): { message: string; pattern: string }[] {
  if (!Array.isArray(errors)) return [];
  return errors
    .filter((e) => e !== null && e !== undefined && e !== '')
    .map((e) => {
      const message = typeof e === 'string' ? e : JSON.stringify(e);
      return { message, pattern: errorPattern(message) };
    });
}
