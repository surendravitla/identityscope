import type { Cell, ReportResult } from '../types.js';

/**
 * Text that a spreadsheet would run as a formula. Prefixing it with an
 * apostrophe keeps it as text (CSV injection protection), because values such
 * as display names come from source systems and cannot be trusted.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(v: Cell): string {
  if (v === null) return '';
  let s = typeof v === 'string' ? v : String(v);
  if (typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a UTF-8 byte order mark so Excel opens accents correctly. */
export function toCsv(result: ReportResult, opts: { bom?: boolean } = {}): string {
  const lines = [result.columns.map((c) => csvCell(c.label)).join(',')];
  for (const row of result.rows) lines.push(row.map(csvCell).join(','));
  return (opts.bom === false ? '' : '﻿') + lines.join('\r\n') + '\r\n';
}
