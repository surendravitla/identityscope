/**
 * java.text.SimpleDateFormat, as the dateFormat transform uses it: format and
 * (lenient) parse in GMT with the en_US locale, plus ISC's named formats.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const NAMED_FORMATS: Record<string, string> = {
  ISO8601: "yyyy-MM-dd'T'HH:mm:ss.SSSZ",
  LDAP: 'yyyyMMddHHmmss.Z',
  PEOPLE_SOFT: 'MM/dd/yyyy',
};

type Tok = { lit: string } | { f: string; n: number };
function tokenize(p: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < p.length) {
    const c = p[i]!;
    if (c === "'") {
      if (p[i + 1] === "'") {
        out.push({ lit: "'" });
        i += 2;
        continue;
      }
      const j = p.indexOf("'", i + 1);
      const end = j < 0 ? p.length : j;
      out.push({ lit: p.slice(i + 1, end).replace(/''/g, "'") });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let j = i;
      while (p[j] === c) j++;
      if (!'GyYMLwWDdFEuaHkKhmsSzZX'.includes(c)) throw new Error(`IllegalArgumentException: Illegal pattern character '${c}'`);
      out.push({ f: c, n: j - i });
      i = j;
      continue;
    }
    out.push({ lit: c });
    i++;
  }
  return out;
}
const pad = (n: number, w: number) => String(n).padStart(w, '0');

export function formatJavaDate(d: Date, pattern: string): string {
  let out = '';
  for (const t of tokenize(pattern)) {
    if ('lit' in t) {
      out += t.lit;
      continue;
    }
    const n = t.n;
    switch (t.f) {
      case 'G':
        out += d.getUTCFullYear() > 0 ? 'AD' : 'BC';
        break;
      case 'y':
      case 'Y':
      case 'u':
        if (t.f === 'u') out += String(d.getUTCDay() === 0 ? 7 : d.getUTCDay());
        else out += n === 2 ? pad(d.getUTCFullYear() % 100, 2) : pad(d.getUTCFullYear(), n);
        break;
      case 'M':
      case 'L':
        out += n >= 4 ? MONTHS[d.getUTCMonth()] : n === 3 ? MONTHS[d.getUTCMonth()]!.slice(0, 3) : pad(d.getUTCMonth() + 1, n);
        break;
      case 'd':
        out += pad(d.getUTCDate(), n);
        break;
      case 'D': {
        const start = Date.UTC(d.getUTCFullYear(), 0, 1);
        out += pad(Math.floor((d.getTime() - start) / 86_400_000) + 1, n);
        break;
      }
      case 'E':
        out += n >= 4 ? DAYS[d.getUTCDay()] : DAYS[d.getUTCDay()]!.slice(0, 3);
        break;
      case 'a':
        out += d.getUTCHours() < 12 ? 'AM' : 'PM';
        break;
      case 'H':
        out += pad(d.getUTCHours(), n);
        break;
      case 'k':
        out += pad(d.getUTCHours() === 0 ? 24 : d.getUTCHours(), n);
        break;
      case 'K':
        out += pad(d.getUTCHours() % 12, n);
        break;
      case 'h':
        out += pad(d.getUTCHours() % 12 === 0 ? 12 : d.getUTCHours() % 12, n);
        break;
      case 'm':
        out += pad(d.getUTCMinutes(), n);
        break;
      case 's':
        out += pad(d.getUTCSeconds(), n);
        break;
      case 'S':
        out += pad(d.getUTCMilliseconds(), n);
        break;
      case 'z':
        out += n >= 4 ? 'Greenwich Mean Time' : 'GMT';
        break;
      case 'Z':
        out += '+0000';
        break;
      case 'X':
        out += 'Z';
        break;
      case 'w':
      case 'W':
      case 'F':
        throw new Error(`week-based field '${t.f}' is not available offline`);
    }
  }
  return out;
}

/** Lenient SimpleDateFormat parse in GMT; null when the text does not fit the pattern. */
export function parseJavaDate(text: string, pattern: string): Date | null {
  const toks = tokenize(pattern);
  let i = 0;
  let y = 1970;
  let mo = 0;
  let d = 1;
  let h = 0;
  let mi = 0;
  let s = 0;
  let ms = 0;
  let pm: boolean | null = null;
  let offsetMin = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k]!;
    if ('lit' in t) {
      if (text.slice(i, i + t.lit.length) !== t.lit) return null;
      i += t.lit.length;
      continue;
    }
    // A numeric field right before another numeric field takes exactly its width (yyyyMMdd).
    const nextNumeric = toks[k + 1] && 'f' in toks[k + 1]! && 'yMdHhKkmsSD'.includes((toks[k + 1] as { f: string }).f);
    const readNum = (width: number): number | null => {
      const m = nextNumeric ? new RegExp(`^[+-]?\\d{1,${Math.max(width, 1)}}`).exec(text.slice(i)) : /^[+-]?\d+/.exec(text.slice(i));
      if (!m) return null;
      i += m[0].length;
      return Number(m[0]);
    };
    const readWord = (list: string[]): number | null => {
      const rest = text.slice(i).toLowerCase();
      for (let w = 0; w < list.length; w++) {
        for (const cand of [list[w]!, list[w]!.slice(0, 3)]) {
          if (rest.startsWith(cand.toLowerCase())) {
            i += cand.length;
            return w;
          }
        }
      }
      return null;
    };
    switch (t.f) {
      case 'y':
      case 'Y':
      case 'u': {
        const v = readNum(t.n === 2 ? 2 : 4);
        if (v === null) return null;
        y = t.n <= 2 && v < 100 ? (v + 2000 > new Date().getUTCFullYear() + 20 ? 1900 + v : 2000 + v) : v;
        break;
      }
      case 'M':
      case 'L': {
        if (t.n >= 3) {
          const w = readWord(MONTHS);
          if (w === null) return null;
          mo = w;
        } else {
          const v = readNum(2);
          if (v === null) return null;
          mo = v - 1;
        }
        break;
      }
      case 'd': {
        const v = readNum(2);
        if (v === null) return null;
        d = v;
        break;
      }
      case 'D': {
        const v = readNum(3);
        if (v === null) return null;
        mo = 0;
        d = v;
        break;
      }
      case 'E':
        if (readWord(DAYS) === null) return null;
        break;
      case 'a': {
        const r = text.slice(i, i + 2).toUpperCase();
        if (r !== 'AM' && r !== 'PM') return null;
        pm = r === 'PM';
        i += 2;
        break;
      }
      case 'H':
      case 'k':
      case 'K':
      case 'h': {
        const v = readNum(2);
        if (v === null) return null;
        h = t.f === 'k' && v === 24 ? 0 : t.f === 'h' && v === 12 ? 0 : v;
        break;
      }
      case 'm': {
        const v = readNum(2);
        if (v === null) return null;
        mi = v;
        break;
      }
      case 's': {
        const v = readNum(2);
        if (v === null) return null;
        s = v;
        break;
      }
      case 'S': {
        const v = readNum(3);
        if (v === null) return null;
        ms = v; // SimpleDateFormat reads "5" in ".5" as 5 milliseconds, not 500
        break;
      }
      case 'z':
      case 'Z':
      case 'X': {
        const rest = text.slice(i);
        const m = /^(Z|GMT|UTC|[+-]\d{2}:?\d{2}|[+-]\d{2})/i.exec(rest);
        if (!m) return null;
        i += m[0].length;
        const z = m[0].toUpperCase();
        if (z === 'Z' || z === 'GMT' || z === 'UTC') offsetMin = 0;
        else {
          const sign = z.startsWith('-') ? -1 : 1;
          const digits = z.slice(1).replace(':', '');
          offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || 0));
        }
        break;
      }
      default:
        return null;
    }
  }
  if (pm !== null) h = (h % 12) + (pm ? 12 : 0);
  // Lenient: Date.UTC rolls over out-of-range fields like Java's lenient Calendar.
  const t = Date.UTC(y, mo, d, h, mi, s, ms) - offsetMin * 60_000;
  return Number.isFinite(t) ? new Date(t) : null;
}

const WIN32_EPOCH_DIFF_MS = 11_644_473_600_000;

/** Parses with a named or SimpleDateFormat pattern. */
export function parseNamed(text: string, format: string): Date | null {
  const v = text.trim();
  if (format === 'EPOCH_TIME_JAVA') return /^-?\d+$/.test(v) ? new Date(Number(v)) : null;
  if (format === 'EPOCH_TIME_WIN32') return /^\d+$/.test(v) ? new Date(Number(BigInt(v) / 10_000n) - WIN32_EPOCH_DIFF_MS) : null;
  if (format === 'ISO8601') {
    // ISC reads ISO 8601 broadly; accept the common shapes.
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
    if (!m) return null;
    const off = !m[8] || m[8] === 'Z' ? 0 : (m[8].startsWith('-') ? -1 : 1) * (Number(m[8].slice(1, 3)) * 60 + Number(m[8].slice(-2)));
    return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0) - off * 60_000);
  }
  if (format === 'LDAP') {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?(Z|[+-]\d{4})?$/.exec(v);
    if (!m) return null;
    const off = !m[7] || m[7] === 'Z' ? 0 : (m[7].startsWith('-') ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3)));
    return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) - off * 60_000);
  }
  return parseJavaDate(v, NAMED_FORMATS[format] ?? format);
}
export function formatNamed(d: Date, format: string): string {
  if (format === 'EPOCH_TIME_JAVA') return String(d.getTime());
  if (format === 'EPOCH_TIME_WIN32') return String((BigInt(d.getTime()) + BigInt(WIN32_EPOCH_DIFF_MS)) * 10_000n);
  return formatJavaDate(d, NAMED_FORMATS[format] ?? format);
}
