/**
 * why: one copy for the whole repository, dependency-free so the browser,
 * the preview cards' bundles and every worker can import it. A local copy
 * of one of these fails src/no-copies.test.ts.
 */

/**
 * why: an array is refused. It is an object too, and `[].id` reading
 * undefined hides that the value was the wrong shape.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * example: `asRecord(body.meta).id` reads an optional field off something
 * that may be missing or the wrong shape.
 *
 * invariant: a record comes back as itself, not as a copy.
 */
export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** why: null rather than an empty record, for telling "absent" apart from "empty". */
export function recordOrNull(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/** example: `.filter(isString)` over a mixed array; a string of any length passes. */
export function isString(value: unknown): value is string {
  return typeof value === 'string';
}
