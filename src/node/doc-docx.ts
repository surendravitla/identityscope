/**
 * Writes the architecture document as a Word file (.docx), with nothing but Node itself.
 * A .docx is a zip of XML files. Flow charts are drawn as a row of shaded cells with arrows
 * between them, which Word, LibreOffice and Google Docs all show the same way and people can edit.
 */
import { deflateRawSync } from 'node:zlib';
import { docBlocks, type Architecture, type Audience, type DocTable, type FlowNode, type FlowStep } from '../core/architecture.js';

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip file from named parts. Dates are fixed so the same content gives the same file. */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const z = deflateRawSync(f.data);
    const crc = crc32(f.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0, 10);
    h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(z.length, 18);
    h.writeUInt32LE(f.data.length, 22);
    h.writeUInt16LE(name.length, 26);
    local.push(h, name, z);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(z.length, 20);
    c.writeUInt32LE(f.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + z.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

// Characters XML does not allow are dropped; the rest is kept as it is, in any script.
const x = (s: string) => s.replace(/[^\u0009\u000a\u000d -퟿-�]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const run = (text: string, o: { bold?: boolean; color?: string; size?: number } = {}) =>
  `<w:r><w:rPr>${o.bold ? '<w:b/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : ''}</w:rPr><w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
const para = (inner: string, o: { style?: string; after?: number; before?: number; align?: string; keep?: boolean; pageBreak?: boolean } = {}) =>
  `<w:p><w:pPr>${o.style ? `<w:pStyle w:val="${o.style}"/>` : ''}${o.keep ? '<w:keepNext/>' : ''}${o.pageBreak ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 120}"/>${o.align ? `<w:jc w:val="${o.align}"/>` : ''}</w:pPr>${inner}</w:p>`;
const BORDER = (c = 'D5DCE6') => ['top', 'left', 'bottom', 'right'].map((s) => `<w:${s} w:val="single" w:sz="6" w:space="0" w:color="${c}"/>`).join('');
const NONE = ['top', 'left', 'bottom', 'right'].map((s) => `<w:${s} w:val="nil"/>`).join('');
const cell = (inner: string, w: number, o: { fill?: string; borders?: string; valign?: string } = {}) =>
  `<w:tc><w:tcPr><w:tcW w:w="${Math.round(w)}" w:type="dxa"/>${o.borders ? `<w:tcBorders>${o.borders}</w:tcBorders>` : ''}${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ''}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tcMar>${o.valign ? `<w:vAlign w:val="${o.valign}"/>` : ''}</w:tcPr>${inner}</w:tc>`;
const WIDTH = 9360; // text width in twentieths of a point (letter or A4 with one-inch margins fits)

function table(t: DocTable): string {
  const rel = t.widths && t.widths.length === t.columns.length ? t.widths : t.columns.map(() => 1);
  const sum = rel.reduce((a, b) => a + b, 0);
  const ws = rel.map((r) => (r / sum) * WIDTH);
  const head = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${t.columns.map((c, i) => cell(para(run(c, { bold: true, color: 'FFFFFF', size: 17 }), { after: 0 }), ws[i]!, { fill: '0F1B2D', borders: BORDER('0F1B2D') })).join('')}</w:tr>`;
  const rows = t.rows.map((r, ri) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${t.columns.map((_, i) => cell(para(run(String(r[i] ?? ''), { size: 17, bold: i === 0 }), { after: 0 }), ws[i]!, { fill: ri % 2 ? 'F4F6F9' : undefined, borders: BORDER() })).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${ws.map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`).join('')}</w:tblGrid>${head}${rows}</w:tbl>${para('', { after: 160 })}`;
}

/** Three boxes to a row, an arrow cell between boxes. */
function flow(steps: FlowStep[]): string {
  const per = 3;
  const arrow = 420;
  const box = (WIDTH - arrow * (per - 1)) / per;
  let out = '';
  for (let i = 0; i < steps.length; i += per) {
    const row = steps.slice(i, i + per);
    const cells: string[] = [];
    const grid: number[] = [];
    row.forEach((s, j) => {
      cells.push(cell(para(run(s.title, { bold: true, size: 20 }), { after: 40 }) + para(run(s.text, { size: 17, color: '5B6676' }), { after: 0 }), box, { fill: i === 0 && j === 0 ? 'DBE3F6' : 'FFFFFF', borders: `<w:top w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/><w:left w:val="single" w:sz="24" w:space="0" w:color="1D4FD0"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/><w:right w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/>` }));
      grid.push(box);
      if (j < per - 1) {
        const last = j === row.length - 1;
        cells.push(cell(para(last ? '' : run('→', { bold: true, color: '1D4FD0', size: 28 }), { after: 0, align: 'center' }), arrow, { borders: NONE, valign: 'center' }));
        grid.push(arrow);
      }
    });
    // A short row keeps the width of a full one.
    for (let j = row.length; j < per; j++) {
      cells.push(cell(para('', { after: 0 }), box, { borders: NONE }));
      grid.push(box);
      if (j < per - 1) {
        cells.push(cell(para('', { after: 0 }), arrow, { borders: NONE }));
        grid.push(arrow);
      }
    }
    out += `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr></w:tbl>`;
    out += para(i + per < steps.length ? run('↓', { bold: true, color: '1D4FD0', size: 28 }) : '', { after: i + per < steps.length ? 40 : 200, before: i + per < steps.length ? 40 : 0, align: 'center' });
  }
  return out;
}

const tableOf = (grid: number[], rows: string) => `<w:tbl><w:tblPr><w:tblW w:w="${Math.round(grid.reduce((a, b) => a + b, 0))}" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;

function facts(list: { label: string; value: string }[]): string {
  const cols = Math.min(4, list.length) || 1;
  const cw = WIDTH / cols;
  let rows = '';
  for (let i = 0; i < list.length; i += cols) {
    rows += `<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: cols }, (_, j) => {
      const f = list[i + j];
      return cell(f ? para(run(f.value, { bold: true, size: 30 }), { after: 0 }) + para(run(f.label, { color: '5B6676', size: 17 }), { after: 0 }) : para('', { after: 0 }), cw, { borders: f ? BORDER() : NONE, fill: f ? 'F4F6F9' : undefined });
    }).join('')}</w:tr>`;
  }
  return tableOf(Array.from({ length: cols }, () => cw), rows) + para('', { after: 160 });
}

function kv(rows: [string, string][]): string {
  const line = `<w:top w:val="nil"/><w:left w:val="nil"/><w:right w:val="nil"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D5DCE6"/>`;
  return tableOf([2700, WIDTH - 2700], rows.map(([k, v]) => `<w:tr>${cell(para(run(k, { bold: true, color: '5B6676', size: 19 }), { after: 0 }), 2700, { borders: line })}${cell(para(run(v, { size: 19 }), { after: 0 }), WIDTH - 2700, { borders: line })}</w:tr>`).join('')) + para('', { after: 160 });
}

/** Boxes one under the other with arrows; a decision is tinted. */
function vflow(nodes: FlowNode[]): string {
  let out = '';
  nodes.forEach((n, i) => {
    const w = n.kind === 'decision' ? 6400 : 5200;
    const fill = n.kind === 'decision' ? 'FFF3D6' : n.kind === 'start' ? 'DBE3F6' : n.kind === 'end' ? 'F4F6F9' : 'FFFFFF';
    const edge = n.kind === 'decision' ? BORDER('D9A514') : `<w:top w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/><w:left w:val="single" w:sz="24" w:space="0" w:color="1D4FD0"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/><w:right w:val="single" w:sz="8" w:space="0" w:color="D5DCE6"/>`;
    out += tableOf([w], `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(para(run(n.title, { bold: true, size: 20 }), { after: 30 }) + para(run(n.text, { size: 17, color: '5B6676' }), { after: 0 }), w, { fill, borders: edge })}</w:tr>`);
    out += para(i < nodes.length - 1 ? run('↓', { bold: true, color: '1D4FD0', size: 26 }) : '', { after: i < nodes.length - 1 ? 20 : 200, before: i < nodes.length - 1 ? 20 : 0, align: 'center' });
  });
  return out;
}

function note(title: string, text: string): string {
  const dash = ['top', 'left', 'bottom', 'right'].map((x) => `<w:${x} w:val="dashed" w:sz="8" w:space="0" w:color="94A3B8"/>`).join('');
  return para('', { after: 80 }) + tableOf([WIDTH], `<w:tr>${cell(para(run(title, { bold: true, color: '1D4FD0', size: 20 }), { after: 60 }) + para(run(text, { size: 20 }), { after: 0 }), WIDTH, { fill: 'F8FAFC', borders: dash })}</w:tr>`) + para('', { after: 160 });
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:color w:val="1A2433"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="2400" w:after="160"/></w:pPr><w:rPr><w:b/><w:color w:val="0F1B2D"/><w:sz w:val="64"/><w:szCs w:val="64"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:pageBreakBefore/><w:spacing w:before="0" w:after="200"/><w:pBdr><w:bottom w:val="single" w:sz="18" w:space="6" w:color="2563EB"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="0F1B2D"/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="1D4FD0"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360" w:hanging="240"/><w:spacing w:after="100"/></w:pPr></w:style>
</w:styles>`;

export function architectureDocx(a: Architecture, audience: Audience): Buffer {
  let body = '';
  for (const b of docBlocks(a, audience)) {
    if (b.type === 'cover') {
      body += para(run(b.title), { style: 'Title' });
      body += para(run(b.sub, { color: '5B6676', size: 22 }), { after: 480 });
      const cols = 3;
      const cw = WIDTH / cols;
      let rows = '';
      for (let i = 0; i < b.facts.length; i += cols) {
        rows += `<w:tr>${[0, 1, 2].map((j) => {
          const f = b.facts[i + j];
          return cell(f ? para(run(f.value, { bold: true, size: 40 }), { after: 0 }) + para(run(f.label, { color: '5B6676', size: 18 }), { after: 0 }) : para('', { after: 0 }), cw, { borders: f ? BORDER() : NONE, fill: f ? 'F4F6F9' : undefined });
        }).join('')}</w:tr>`;
      }
      body += `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${[0, 1, 2].map(() => `<w:gridCol w:w="${Math.round(cw)}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
    } else if (b.type === 'h1') body += para(run(b.text), { style: 'Heading1' });
    else if (b.type === 'h2') body += para(run(b.text), { style: 'Heading2' });
    else if (b.type === 'p') body += para(run(b.text, b.muted ? { color: '5B6676', size: 19 } : {}));
    else if (b.type === 'bullets') body += b.items.map((it, n) => para(run(b.numbered ? `${n + 1}.  ` : '•  ', { color: '1D4FD0', bold: true }) + run(it), { style: 'Bullet' })).join('');
    else if (b.type === 'flow') body += flow(b.steps);
    else if (b.type === 'facts') body += facts(b.facts);
    else if (b.type === 'kv') body += kv(b.rows);
    else if (b.type === 'vflow') body += vflow(b.nodes);
    else if (b.type === 'note') body += note(b.title, b.text);
    else body += table(b.table);
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(a.title)}</dc:title><dc:creator>IdentityScope</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${a.generated.slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const f = (name: string, s: string) => ({ name, data: Buffer.from(s, 'utf8') });
  return zip([f('[Content_Types].xml', types), f('_rels/.rels', rels), f('word/document.xml', doc), f('word/styles.xml', STYLES), f('word/_rels/document.xml.rels', docRels), f('docProps/core.xml', core)]);
}
