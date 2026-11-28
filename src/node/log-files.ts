/**
 * Reads log files from this computer, line by line: one file or every log file in a folder,
 * plain or gzip. Used by the ccg.log reader. Nothing is copied or kept.
 */
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

const LOG_FILE = /\.(log|txt|json|jsonl)(\.\d+)?(\.gz)?$|\.log\.[\w-]+$/i;
const MAX_FILES = 60;

/** The files to read for a path: the file itself, or the log files of a folder, oldest first. */
export function logFilesAt(path: string): { file: string; size: number }[] {
  let st;
  try {
    st = statSync(path);
  } catch {
    throw Object.assign(new Error('There is no file or folder at that path on this computer.'), { status: 400 });
  }
  if (st.isFile()) return [{ file: path, size: st.size }];
  if (!st.isDirectory()) throw Object.assign(new Error('That path is neither a file nor a folder.'), { status: 400 });
  const found = readdirSync(path)
    .filter((f) => LOG_FILE.test(f))
    .map((f) => {
      const full = join(path, f);
      try {
        const s = statSync(full);
        return s.isFile() ? { file: full, size: s.size, at: s.mtimeMs } : undefined;
      } catch {
        return undefined;
      }
    })
    .filter((x): x is { file: string; size: number; at: number } => !!x)
    .sort((a, b) => a.at - b.at);
  if (!found.length) throw Object.assign(new Error('That folder holds no log files (.log, .log.1, .gz, .txt, .json).'), { status: 400 });
  return found.slice(-MAX_FILES).map(({ file, size }) => ({ file, size }));
}

const MAX_LINE = 4 * 1024 * 1024;

/**
 * Lines of a stream; gzip is unpacked when `gzip` is set. A "line" longer than 4 MB is not a log
 * line (a binary file, say): it is passed on as a short marker instead of being held in memory.
 */
export async function* linesOfStream(input: Readable, gzip = false): AsyncGenerator<string> {
  const src: Readable = gzip ? input.pipe(createGunzip()) : input;
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let skipping = false;
  for await (const chunk of src) {
    pending += decoder.write(chunk as Buffer);
    let nl: number;
    while ((nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl);
      pending = pending.slice(nl + 1);
      if (skipping) {
        skipping = false;
        yield '(line too long)';
      } else yield line.endsWith('\r') ? line.slice(0, -1) : line;
    }
    if (pending.length > MAX_LINE) {
      pending = '';
      skipping = true;
    }
  }
  pending += decoder.end();
  if (skipping) yield '(line too long)';
  else if (pending) yield pending;
}

/** Lines of every file, with progress by size. */
export async function* linesOfFiles(files: { file: string; size: number }[], onProgress?: (m: string) => void): AsyncGenerator<string> {
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  let done = 0;
  let n = 0;
  for (const [i, f] of files.entries()) {
    const stream = createReadStream(f.file);
    let seen = 0;
    stream.on('data', (c) => (seen += c.length));
    for await (const line of linesOfStream(stream, /\.gz$/i.test(f.file))) {
      yield line;
      if (++n % 50_000 === 0) onProgress?.(`Reading file ${i + 1} of ${files.length}... ${Math.round(((done + seen) / total) * 100)}%`);
    }
    done += f.size;
  }
}
