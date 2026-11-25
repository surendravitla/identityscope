import { inflateRawSync } from 'node:zlib';

/** Reads every entry of a zip (stored or deflated), for tests. */
export function unzip(b: Uint8Array): Map<string, Buffer> {
  const buf = Buffer.from(b);
  const out = new Map<string, Buffer>();
  let i = 0;
  while (i + 4 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const n = buf.readUInt16LE(i + 26);
    const e = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + n).toString('utf8');
    const raw = buf.subarray(i + 30 + n + e, i + 30 + n + e + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
    i += 30 + n + e + size;
  }
  return out;
}

/** All text of a zip's entries, joined (for searching an XLSX in tests). */
export const zipText = (b: Uint8Array) => [...unzip(b).values()].map((x) => x.toString('utf8')).join('\n');
