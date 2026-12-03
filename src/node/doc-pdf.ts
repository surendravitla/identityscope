/**
 * Writes the architecture document as a PDF, with nothing but Node itself: text in the built-in
 * Helvetica fonts, tables, and flow charts drawn as boxes and arrows.
 * Text outside Western European letters cannot be drawn with these fonts and shows as "?";
 * the Word file keeps every character.
 */
import { deflateSync } from 'node:zlib';
import { docBlocks, type Architecture, type Audience, type DocTable, type FlowNode, type FlowStep } from '../core/architecture.js';

// Advance widths (per 1000 units) of characters 32..126 in Helvetica and Helvetica-Bold.
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

/** Characters the built-in fonts can draw (WinAnsi), with a few common replacements. */
function clean(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/→/g, '->')
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/[^\x20-\x7e¡-ÿ]/g, '?');
}
const width = (s: string, size: number, bold = false): number => {
  const w = bold ? W_BOLD : W_REG;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c >= 32 && c <= 126 ? w[c - 32]! : 556;
  }
  return (n * size) / 1000;
};
function wrap(text: string, max: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of clean(text).split(' ').filter(Boolean)) {
    // A word wider than the column is cut.
    while (width(word, size, bold) > max) {
      let k = word.length - 1;
      while (k > 1 && width(word.slice(0, k), size, bold) > max - width(line ? `${line} ` : '', size, bold)) k--;
      if (line && k <= 1) {
        lines.push(line);
        line = '';
        continue;
      }
      lines.push((line ? `${line} ` : '') + word.slice(0, k));
      line = '';
      word = word.slice(k);
    }
    const next = line ? `${line} ${word}` : word;
    if (width(next, size, bold) <= max) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}
const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[\u0080-ÿ]/g, (c) => `\\${c.charCodeAt(0).toString(8)}`);
const rgb = (hex: string) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 48;
const NAVY = '#0f1b2d';
const TEAL = '#1d4fd0';
const TEXT = '#1a2433';
const MUTED = '#5b6676';
const LINE = '#d5dce6';
const SOFT = '#dbe3f6';
const SUNK = '#f4f6f9';

class Pdf {
  pages: string[][] = [];
  cur: string[] = [];
  y = 0;
  outline: { title: string; page: number }[] = [];
  newPage(): void {
    this.cur = [];
    this.pages.push(this.cur);
    this.y = PAGE_H - M;
  }
  need(h: number): void {
    if (this.y - h < M + 18) this.newPage();
  }
  rect(x: number, y: number, w: number, h: number, fill?: string, stroke?: string): void {
    this.cur.push(`${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG 0.7 w ` : ''}${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color = LINE, w = 0.7): void {
    this.cur.push(`${rgb(color)} RG ${w} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
  }
  text(s: string, x: number, y: number, size: number, bold = false, color = TEXT): void {
    this.cur.push(`BT ${rgb(color)} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${esc(clean(s))}) Tj ET`);
  }
  para(text: string, size = 10.5, o: { bold?: boolean; color?: string; x?: number; w?: number; gap?: number } = {}): void {
    const x = o.x ?? M;
    const lines = wrap(text, o.w ?? PAGE_W - M - x, size, o.bold);
    const lh = size * 1.42;
    for (const l of lines) {
      this.need(lh);
      this.y -= lh;
      this.text(l, x, this.y + size * 0.28, size, o.bold, o.color);
    }
    this.y -= o.gap ?? 6;
  }
  bullets(items: string[], numbered = false): void {
    items.forEach((it, n) => {
      const lines = wrap(it, PAGE_W - 2 * M - (numbered ? 22 : 14), 10.5);
      this.need(lines.length * 15 + 4);
      if (numbered) this.text(`${n + 1}.`, M + 2, this.y - 12, 10.5, true, TEAL);
      else this.rect(M + 2, this.y - 10.5, 3.4, 3.4, TEAL);
      for (const l of lines) {
        this.y -= 15;
        this.text(l, M + (numbered ? 22 : 14), this.y + 3, 10.5);
      }
      this.y -= 5;
    });
    this.y -= 4;
  }
  /** A row of small tiles, each a big value over a label. */
  facts(facts: { label: string; value: string }[]): void {
    const cols = Math.min(4, facts.length) || 1;
    const gap = 10;
    const cw = (PAGE_W - 2 * M - gap * (cols - 1)) / cols;
    for (let i = 0; i < facts.length; i += cols) {
      this.need(58);
      facts.slice(i, i + cols).forEach((f, j) => {
        const x = M + j * (cw + gap);
        this.rect(x, this.y - 48, cw, 48, SUNK, LINE);
        let size = 16;
        while (size > 9 && width(clean(f.value), size, true) > cw - 20) size -= 1;
        this.text(wrap(f.value, cw - 20, size, true)[0]!, x + 10, this.y - 22, size, true);
        this.text(f.label, x + 10, this.y - 38, 8.8, false, MUTED);
      });
      this.y -= 56;
    }
    this.y -= 4;
  }
  /** Name on the left, value on the right. */
  kv(rows: [string, string][]): void {
    const kw = 150;
    for (const [k, v] of rows) {
      const lines = wrap(v, PAGE_W - 2 * M - kw - 8, 10);
      const h = lines.length * 13.6 + 6;
      this.need(h);
      this.text(k, M, this.y - 12, 10, true, MUTED);
      lines.forEach((l, i) => this.text(l, M + kw + 8, this.y - 12 - i * 13.6, 10));
      this.y -= h;
      this.line(M, this.y, PAGE_W - M, this.y, LINE, 0.3);
    }
    this.y -= 10;
  }
  /** Boxes one under the other with arrows; a decision is tinted and lists its branches. */
  vflow(nodes: FlowNode[]): void {
    nodes.forEach((n, i) => {
      const bw = n.kind === 'decision' ? 400 : 320;
      const x = (PAGE_W - bw) / 2;
      const title = wrap(n.title, bw - 24, 10.5, true);
      const body = wrap(n.text, bw - 24, 9);
      const bh = title.length * 14 + body.length * 12.2 + 16;
      this.need(bh + 22);
      const fill = n.kind === 'decision' ? '#fff3d6' : n.kind === 'start' ? SOFT : n.kind === 'end' ? SUNK : '#ffffff';
      this.rect(x, this.y - bh, bw, bh, fill, n.kind === 'decision' ? '#d9a514' : LINE);
      if (n.kind !== 'decision') this.rect(x, this.y - bh, 3, bh, TEAL);
      let ty = this.y - 8;
      for (const l of title) {
        ty -= 14;
        this.text(l, x + 12, ty + 4, 10.5, true);
      }
      for (const l of body) {
        ty -= 12.2;
        this.text(l, x + 12, ty + 3.4, 9, false, MUTED);
      }
      this.y -= bh;
      if (i < nodes.length - 1) {
        const cx = PAGE_W / 2;
        this.line(cx, this.y - 2, cx, this.y - 11, TEAL, 1.2);
        this.cur.push(`${rgb(TEAL)} rg ${(cx - 3.5).toFixed(1)} ${(this.y - 10).toFixed(1)} m ${(cx + 3.5).toFixed(1)} ${(this.y - 10).toFixed(1)} l ${cx.toFixed(1)} ${(this.y - 16).toFixed(1)} l f`);
        this.y -= 18;
      }
    });
    this.y -= 14;
  }
  /** What the person wrote about a chapter, in a dashed box. */
  note(title: string, text: string): void {
    const lines = wrap(text, PAGE_W - 2 * M - 28, 10);
    const h = lines.length * 14 + 40;
    this.need(h + 10);
    this.y -= 8;
    this.cur.push(`${rgb(SUNK)} rg ${rgb('#94a3b8')} RG 1 w [4 3] 0 d ${M} ${(this.y - h).toFixed(1)} ${(PAGE_W - 2 * M).toFixed(1)} ${h.toFixed(1)} re B [] 0 d`);
    this.text(title, M + 14, this.y - 20, 10.5, true, TEAL);
    lines.forEach((l, i) => this.text(l, M + 14, this.y - 36 - i * 14, 10));
    this.y -= h + 12;
  }
  /** Boxes joined by arrows, three to a row. */
  flow(steps: FlowStep[]): void {
    const per = 3;
    const gap = 22;
    const bw = (PAGE_W - 2 * M - gap * (per - 1)) / per;
    for (let i = 0; i < steps.length; i += per) {
      const row = steps.slice(i, i + per);
      const laid = row.map((s) => ({ title: wrap(s.title, bw - 20, 10.5, true), body: wrap(s.text, bw - 20, 9) }));
      const bh = Math.max(...laid.map((l) => l.title.length * 14 + l.body.length * 12.2 + 20));
      this.need(bh + 16);
      const top = this.y;
      row.forEach((_, j) => {
        const x = M + j * (bw + gap);
        this.rect(x, top - bh, bw, bh, j === 0 && i === 0 ? SOFT : '#ffffff', i === 0 && j === 0 ? TEAL : LINE);
        this.rect(x, top - bh, 3, bh, TEAL);
        let ty = top - 10;
        for (const l of laid[j]!.title) {
          ty -= 14;
          this.text(l, x + 12, ty + 4, 10.5, true);
        }
        for (const l of laid[j]!.body) {
          ty -= 12.2;
          this.text(l, x + 12, ty + 3.4, 9, false, MUTED);
        }
        if (j < row.length - 1) this.arrow(x + bw + 3, top - bh / 2, x + bw + gap - 3, top - bh / 2);
      });
      this.y = top - bh;
      if (i + per < steps.length) {
        // Down to the next row: an arrow under the last box of this row.
        const x = M + (row.length - 1) * (bw + gap) + bw / 2;
        this.cur.push(`${rgb(TEAL)} RG 1.2 w ${x.toFixed(1)} ${(this.y - 2).toFixed(1)} m ${x.toFixed(1)} ${(this.y - 9).toFixed(1)} l ${(M + bw / 2).toFixed(1)} ${(this.y - 9).toFixed(1)} l ${(M + bw / 2).toFixed(1)} ${(this.y - 14).toFixed(1)} l S`);
        this.cur.push(`${rgb(TEAL)} rg ${(M + bw / 2 - 3.5).toFixed(1)} ${(this.y - 13).toFixed(1)} m ${(M + bw / 2 + 3.5).toFixed(1)} ${(this.y - 13).toFixed(1)} l ${(M + bw / 2).toFixed(1)} ${(this.y - 19).toFixed(1)} l f`);
        this.y -= 20;
      }
    }
    this.y -= 14;
  }
  arrow(x1: number, y: number, x2: number, _y2: number): void {
    this.line(x1, y, x2 - 5, y, TEAL, 1.2);
    this.cur.push(`${rgb(TEAL)} rg ${(x2 - 6).toFixed(1)} ${(y + 3.5).toFixed(1)} m ${(x2 - 6).toFixed(1)} ${(y - 3.5).toFixed(1)} l ${x2.toFixed(1)} ${y.toFixed(1)} l f`);
  }
  table(t: DocTable): void {
    const total = PAGE_W - 2 * M;
    const rel = t.widths && t.widths.length === t.columns.length ? t.widths : t.columns.map(() => 1);
    const sum = rel.reduce((a, b) => a + b, 0);
    const ws = rel.map((r) => (r / sum) * total);
    const size = 8.6;
    const lh = 11.2;
    const head = () => {
      const lines = t.columns.map((c, i) => wrap(c, ws[i]! - 10, size, true));
      const h = Math.max(...lines.map((l) => l.length)) * lh + 9;
      this.need(h + 30);
      this.rect(M, this.y - h, total, h, NAVY);
      let x = M;
      lines.forEach((ls, i) => {
        ls.forEach((l, k) => this.text(l, x + 5, this.y - 6 - (k + 1) * lh + 3.4, size, true, '#ffffff'));
        x += ws[i]!;
      });
      this.y -= h;
    };
    head();
    t.rows.forEach((r, ri) => {
      const lines = t.columns.map((_, i) => wrap(String(r[i] ?? ''), ws[i]! - 10, size).slice(0, 14));
      const h = Math.max(...lines.map((l) => l.length)) * lh + 8;
      if (this.y - h < M + 18) {
        this.newPage();
        head();
      }
      if (ri % 2 === 1) this.rect(M, this.y - h, total, h, SUNK);
      let x = M;
      lines.forEach((ls, i) => {
        ls.forEach((l, k) => this.text(l, x + 5, this.y - 5 - (k + 1) * lh + 3.4, size, i === 0));
        x += ws[i]!;
      });
      this.y -= h;
      this.line(M, this.y, M + total, this.y, LINE, 0.4);
    });
    this.y -= 14;
  }
}

export function architecturePdf(a: Architecture, audience: Audience): Buffer {
  const pdf = new Pdf();
  for (const b of docBlocks(a, audience)) {
    if (b.type === 'cover') {
      pdf.newPage();
      pdf.rect(0, PAGE_H - 330, PAGE_W, 330, NAVY);
      pdf.rect(M, PAGE_H - 96, 44, 5, '#2563eb');
      let y = PAGE_H - 150;
      for (const l of wrap(b.title, PAGE_W - 2 * M, 30, true)) {
        pdf.text(l, M, y, 30, true, '#ffffff');
        y -= 38;
      }
      for (const l of wrap(b.sub, PAGE_W - 2 * M, 11.5)) {
        pdf.text(l, M, y - 4, 11.5, false, '#c9d3e0');
        y -= 16;
      }
      const cols = 3;
      const cw = (PAGE_W - 2 * M - 16 * (cols - 1)) / cols;
      b.facts.forEach((f, i) => {
        const x = M + (i % cols) * (cw + 16);
        const top = PAGE_H - 370 - Math.floor(i / cols) * 86;
        pdf.rect(x, top - 70, cw, 70, '#ffffff', LINE);
        pdf.text(f.value, x + 14, top - 34, 22, true);
        pdf.text(f.label, x + 14, top - 54, 10, false, MUTED);
      });
      pdf.y = PAGE_H - 370 - Math.ceil(b.facts.length / cols) * 86 - 10;
    } else if (b.type === 'h1') {
      pdf.newPage();
      pdf.outline.push({ title: b.text, page: pdf.pages.length });
      pdf.rect(M, pdf.y - 6, 36, 4, '#2563eb');
      pdf.y -= 16;
      pdf.para(b.text, 22, { bold: true, gap: 10 });
    } else if (b.type === 'h2') {
      pdf.need(60);
      pdf.y -= 8;
      pdf.para(b.text, 13.5, { bold: true, color: TEAL, gap: 3 });
    } else if (b.type === 'p') pdf.para(b.text, b.muted ? 9.5 : 10.5, { color: b.muted ? MUTED : TEXT });
    else if (b.type === 'bullets') pdf.bullets(b.items, b.numbered);
    else if (b.type === 'flow') pdf.flow(b.steps);
    else if (b.type === 'facts') pdf.facts(b.facts);
    else if (b.type === 'kv') pdf.kv(b.rows);
    else if (b.type === 'vflow') pdf.vflow(b.nodes);
    else if (b.type === 'note') pdf.note(b.title, b.text);
    else pdf.table(b.table);
  }
  // Contents, as the second page.
  const body = pdf.pages;
  pdf.newPage();
  const toc = pdf.pages.pop()!;
  pdf.cur = toc;
  pdf.rect(M, pdf.y - 6, 36, 4, '#2563eb');
  pdf.y -= 16;
  pdf.para('Contents', 22, { bold: true, gap: 12 });
  for (const o of pdf.outline) {
    pdf.y -= 20;
    pdf.text(o.title, M, pdf.y + 4, 11.5);
    const n = String(o.page + 1);
    pdf.text(n, PAGE_W - M - width(n, 11.5), pdf.y + 4, 11.5, false, MUTED);
    pdf.line(M, pdf.y - 3, PAGE_W - M, pdf.y - 3, LINE, 0.4);
  }
  body.splice(1, 0, toc);
  const footer = clean(`${a.tenant} · ${audience === 'leadership' ? 'summary' : 'full document'} · ${a.generated.slice(0, 10)}`).replace(/\?/g, '-');
  body.forEach((p, i) => {
    if (i === 0) return;
    p.push(`BT ${rgb(MUTED)} rg /F1 8.5 Tf ${M} 28 Td (${esc(footer)}) Tj ET`);
    const n = `Page ${i + 1} of ${body.length}`;
    p.push(`BT ${rgb(MUTED)} rg /F1 8.5 Tf ${(PAGE_W - M - width(n, 8.5)).toFixed(1)} 28 Td (${n}) Tj ET`);
  });

  // Objects: 1 catalog, 2 pages, 3 and 4 fonts, then a page and its content stream for each page.
  const objs: Buffer[] = [];
  const add = (s: string | Buffer) => objs.push(typeof s === 'string' ? Buffer.from(s, 'latin1') : s);
  const kids = body.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(`<< /Type /Pages /Kids [${kids}] /Count ${body.length} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  body.forEach((p, i) => {
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    const z = deflateSync(Buffer.from(p.join('\n'), 'latin1'));
    add(Buffer.concat([Buffer.from(`<< /Length ${z.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), z, Buffer.from('\nendstream', 'latin1')]));
  });
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets: number[] = [];
  let pos = parts[0]!.length;
  objs.forEach((o, i) => {
    offsets.push(pos);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), o, Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(b);
    pos += b.length;
  });
  const title = clean(a.title).replace(/[()\\]/g, '');
  const info = Buffer.from(`${objs.length + 1} 0 obj\n<< /Title (${title}) /Producer (IdentityScope) >>\nendobj\n`, 'latin1');
  offsets.push(pos);
  parts.push(info);
  pos += info.length;
  const xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info ${objs.length + 1} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}
