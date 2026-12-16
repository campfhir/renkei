/**
 * vendor: RFC 9110, section 14. One range of bytes is honoured. What a server
 * may ignore is ignored and the whole file is served, which is always a correct
 * answer: another unit, more than one range, a header that does not parse.
 */

/** invariant: `start` and `end` are both included. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * invariant: `unsatisfiable` (a 416) is a range that starts at or past the end,
 * or asks for the last zero bytes. No header, or one to ignore, is the whole
 * file.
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
    // vendor: `-N` is the last N bytes.
    const count = Number(last);
    if (count === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - count), end: size - 1 };
  }
  const start = Number(first);
  const end = last === '' ? size - 1 : Number(last);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return 'whole';
  // vendor: a range that ends before it starts is not a range: ignored.
  if (last !== '' && end < start) return 'whole';
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

/**
 * vendor: with no `If-Range` the range applies; with one, only when it is the
 * file's current entity tag. A date, a weak tag or another tag means the file
 * may have changed since the client got its first part, and the whole file is
 * sent.
 */
export function rangeStillApplies(ifRange: string | null, etag: string): boolean {
  return ifRange === null || ifRange.trim() === etag;
}
