import { zipText } from './unzip.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { csvCell, toCsv } from '../core/output/csv.js';
import { toHtml } from '../core/output/html.js';
import { toXlsx } from '../core/output/xlsx.js';
import { crc32 } from '../core/output/zip.js';
import type { ReportResult } from '../core/types.js';

const result: ReportResult = {
  definition: { id: 'demo', name: 'Demo <report>', description: 'Test & check', from: { dataset: 'identities' }, columns: [] },
  params: { sourceName: 'AD' },
  columns: [
    { field: 'a', label: 'Name', format: 'text' },
    { field: 'b', label: 'Count', format: 'number' },
    { field: 'c', label: 'Active', format: 'boolean' },
    { field: 'd', label: 'Note', format: 'text' },
  ],
  rows: [
    ['Alice, "Al"', 3, true, '=HYPERLINK("http://evil","x")'],
    ['Bob\nSmith', null, false, '<script>alert(1)</script>'],
    ['Zoë \u0007bell', 0, null, '-2+3'],
  ],
  generatedAt: '2026-11-20T12:00:00.000Z',
  tenant: 'acme.api.identitynow.com',
  stats: { fetched: { identities: 3 }, rows: 3, truncated: false, durationMs: 5 },
  warnings: ['A note'],
};

describe('CSV', () => {
  it('quotes, keeps a BOM and neutralizes formulas', () => {
    const csv = toCsv(result);
    assert.ok(csv.startsWith('﻿Name,Count,Active,Note\r\n'));
    assert.match(csv, /"Alice, ""Al""",3,true,"'=HYPERLINK\(""http:\/\/evil"",""x""\)"/);
    assert.match(csv, /"Bob\nSmith",,false,<script>/);
    assert.match(csv, /,'-2\+3\r\n$/);
    assert.equal(csvCell(-5), '-5', 'numbers are not prefixed');
    assert.equal(csvCell(' padded '), '" padded "');
  });
});

describe('HTML', () => {
  it('escapes everything from the tenant', () => {
    const html = toHtml(result);
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /<title>Demo &lt;report&gt;<\/title>/);
    assert.match(html, /Test &amp; check/);
  });
  it('can show only the first rows', () => {
    const html = toHtml(result, { maxRows: 1 });
    assert.match(html, /Showing the first 1 rows/);
    assert.ok(!html.includes('Bob'));
  });
});

describe('XLSX', () => {
  it('computes CRC-32 like zlib', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  });

  it('produces a workbook that spreadsheet software opens', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iscr-'));
    const file = join(dir, 'demo.xlsx');
    writeFileSync(file, toXlsx(result));
    const script = `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb["Report"]
rows = [[c.value for c in r] for r in ws.iter_rows()]
about = {r[0].value: r[1].value for r in wb["About"].iter_rows()}
print(json.dumps({"sheets": wb.sheetnames, "rows": rows, "freeze": ws.freeze_panes, "filter": ws.auto_filter.ref, "bold": ws["A1"].font.b, "about": about}))
`;
    let out: string;
    try {
      out = execFileSync('python3', ['-I', '-c', script, file], { encoding: 'utf8' });
    } catch (e) {
      const msg = String((e as { stderr?: string }).stderr ?? e);
      if (/No module named 'openpyxl'|ENOENT/.test(msg)) return; // optional check
      throw e;
    }
    const data = JSON.parse(out) as { sheets: string[]; rows: unknown[][]; freeze: string; filter: string; bold: boolean; about: Record<string, unknown> };
    assert.deepEqual(data.sheets, ['Report', 'About']);
    assert.deepEqual(data.rows[0], ['Name', 'Count', 'Active', 'Note']);
    assert.deepEqual(data.rows[1], ['Alice, "Al"', 3, true, '=HYPERLINK("http://evil","x")']);
    assert.deepEqual(data.rows[2], ['Bob\nSmith', null, false, '<script>alert(1)</script>']);
    assert.deepEqual(data.rows[3], ['Zoë bell', 0, null, '-2+3'], 'control characters are removed');
    assert.equal(data.freeze, 'A2');
    assert.equal(data.filter, 'A1:D4');
    assert.equal(data.bold, true);
    assert.equal(data.about['Report'], 'Demo <report>');
    assert.equal(data.about['Tenant'], 'acme.api.identitynow.com');
    assert.equal(data.about['Note'], 'A note');
  });

  it('stores text that looks like a formula as text, not a formula', () => {
    const text = zipText(toXlsx(result));
    assert.ok(!text.includes('<f>'), 'no formula elements');
    assert.match(text, /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK/);
  });
});

describe('ZIP compression', () => {
  it('compresses large entries, keeps the content exact, and can store instead', async () => {
    const { zip, setZipCompression } = await import('../core/output/zip.js');
    const { unzip } = await import('./unzip.js');
    const big = new TextEncoder().encode('<row><c t="inlineStr"><is><t>svc-account</t></is></c></row>'.repeat(20_000));
    const tiny = new TextEncoder().encode('hi');
    const packed = zip([{ name: 'sheet.xml', data: big }, { name: 'a.txt', data: tiny }]);
    assert.ok(packed.length < big.length / 20, `compressed to ${packed.length} bytes`);
    const back = unzip(packed);
    assert.deepEqual([...back.get('sheet.xml')!], [...big]);
    assert.equal(back.get('a.txt')!.toString(), 'hi');
    try {
      setZipCompression(null);
      const stored = zip([{ name: 'sheet.xml', data: big }]);
      assert.ok(stored.length > big.length, 'stored when compression is not available');
      assert.deepEqual([...unzip(stored).get('sheet.xml')!], [...big]);
    } finally {
      setZipCompression(undefined);
    }
  });
});
