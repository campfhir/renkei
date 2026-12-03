/**
 * How a file is cut into parts on its way in
 * (docs/streaming-uploads-design.md). Pure arithmetic, shared by the
 * routes and the browser's uploader: both must agree on how long part n
 * is without asking each other.
 */

const MIB = 1_048_576;

/** A part is one block in the store, and Azure takes 50,000 blocks in a blob. */
export const MAX_PARTS = 50_000;

/** The part sizes there are, smallest first; every one a whole number of sealing chunks (1 MiB). */
export const PART_SIZES: readonly number[] = [8, 16, 32, 64, 100].map((size) => size * MIB);

/** The largest file the part sizes can carry: 50,000 parts of 100 MiB. */
export const MAX_PLANNED_BYTES = MAX_PARTS * PART_SIZES[PART_SIZES.length - 1];

/**
 * The part size for a file: the smallest that keeps it within
 * `MAX_PARTS`. `smallest` lowers the first choice (a test's megabyte
 * parts); it is used only when it is a whole number of mebibytes and the
 * file still fits. Null for a file no part size can carry, or one with
 * no bytes.
 */
export function partBytesFor(sizeBytes: number, smallest?: number): number | null {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) return null;
  const sizes =
    smallest !== undefined && Number.isInteger(smallest) && smallest >= MIB && smallest % MIB === 0
      ? [smallest, ...PART_SIZES]
      : PART_SIZES;
  return sizes.find((size) => sizeBytes <= size * MAX_PARTS) ?? null;
}

export function partCountFor(sizeBytes: number, partBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / partBytes));
}

export interface PartPlan {
  sizeBytes: number;
  partBytes: number;
  partCount: number;
}

/** How long part `index` is: the part size, or what is left for the last one. Null when there is no such part. */
export function partLength(plan: PartPlan, index: number): number | null {
  if (!Number.isInteger(index) || index < 0 || index >= plan.partCount) return null;
  return index < plan.partCount - 1
    ? plan.partBytes
    : plan.sizeBytes - plan.partBytes * (plan.partCount - 1);
}

/** The parts still to send, ascending, given the ones that are in. */
export function missingParts(plan: PartPlan, stored: readonly number[]): number[] {
  const have = new Set(stored);
  const missing: number[] = [];
  for (let index = 0; index < plan.partCount; index += 1) {
    if (!have.has(index)) missing.push(index);
  }
  return missing;
}
