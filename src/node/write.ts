import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toCsv } from '../core/output/csv.js';
import { toHtml } from '../core/output/html.js';
import { toXlsx } from '../core/output/xlsx.js';
import type { ReportResult } from '../core/types.js';

export type Format = 'xlsx' | 'csv' | 'html' | 'json';
export const FORMATS: Format[] = ['xlsx', 'csv', 'html', 'json'];

export function render(result: ReportResult, format: Format): Uint8Array {
  const enc = new TextEncoder();
  switch (format) {
    case 'xlsx':
      return toXlsx(result);
    case 'csv':
      return enc.encode(toCsv(result));
    case 'html':
      return enc.encode(toHtml(result));
    case 'json':
      return enc.encode(
        JSON.stringify(
          {
            report: { id: result.definition.id, name: result.definition.name },
            tenant: result.tenant,
            generatedAt: result.generatedAt,
            params: result.params,
            scope: result.scope,
            warnings: result.warnings,
            columns: result.columns.map((c) => c.label),
            rows: result.rows,
          },
          null,
          2,
        ),
      );
  }
}

export const MIME: Record<Format, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  html: 'text/html; charset=utf-8',
  json: 'application/json',
};

export function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

export function fileName(base: string, generatedAt: string, format: Format): string {
  return `${base}-${stamp(new Date(generatedAt))}.${format}`;
}

/** Writes the result in each format. `target` is a folder, or a file path when there is one format. */
export function writeOutputs(result: ReportResult, formats: Format[], target: string, base = result.definition.id): string[] {
  const written: string[] = [];
  const singleFile = formats.length === 1 && /\.(xlsx|csv|html|json)$/i.test(target);
  for (const f of formats) {
    const path = singleFile ? target : join(target, fileName(base, result.generatedAt, f));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, render(result, f));
    written.push(path);
  }
  return written;
}
