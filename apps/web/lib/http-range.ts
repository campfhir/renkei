/**
 * The `Range` and `If-Range` request headers, read for a file of a known
 * size (RFC 9110, section 14). One range of bytes is honoured; what a
 * server may ignore is ignored and the whole file is served, which is
 * always a correct answer: another unit, more than one range, a header
 * that does not parse. Pure: headers and a size in, a decision out.
 */

/** Bytes `start` to `end` of a file, both included. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * What a `Range` header asks of a file of `size` bytes: one range inside
 * it, the whole file (no header, or one to ignore), or nothing the file
 * has (`unsatisfiable`: it starts at or past the end, or asks for the
 * last zero bytes) — a 416.
 */
export function parseRange(
  header: string | null,
  size: number
): ByteRange | 'whole' | 'unsatisfiable' {
  if (!header) return 'whole';
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'whole';
  const [, first, last] = match;
  if (first === '' && last === '') return 'whole';
  if (first === '') {
    // The last N bytes.
    const count = Number(last);
    if (count === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - count), end: size - 1 };
  }
  const start = Number(first);
  const end = last === '' ? size - 1 : Number(last);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return 'whole';
  // A range that ends before it starts is not a range: ignored.
  if (last !== '' && end < start) return 'whole';
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

/**
 * Whether a `Range` still applies given the request's `If-Range`: with
 * none it does; with one, only when it is the file's current entity tag.
 * A date, a weak tag or another tag means the file may have changed
 * since the client got its first part, and the whole file is sent.
 */
export function rangeStillApplies(ifRange: string | null, etag: string): boolean {
  return ifRange === null || ifRange.trim() === etag;
}
