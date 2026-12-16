/**
 * invariant: in `batch_processed_files` (migration 089) a file's identity is
 * the SHA-256 of its bytes, scoped to (tenant, share), and whether it was
 * processed is a row lookup, never a judgement.
 *
 * why: two lookups on one ledger. `findProcessedByPath` is discovery's fast
 * path: a listing already carries path, size and modified time, so a file whose
 * triple matches what was recorded when it was hashed is skipped without being
 * read. `findProcessedHashes` is the item-time check, after the bytes were read
 * (they had to be, for OCR) and hashed, and before anything billed happens. A
 * re-copied or renamed file misses the fast path and lands there.
 *
 * why: `recordProcessedFiles` upserts on the hash and rewrites the path, size
 * and modified time, so the fast path follows a file that moved.
 *
 * invariant: callers that opted out of the ledger (`skipProcessed: false`) call
 * none of these.
 */

import { getDataStore } from '@renkei/db';

export interface ProcessedFileRow {
  contentHash: string;
  path: string;
  size: number;
  modifiedAt: Date | null;
}

export interface ProcessedFileInput {
  contentHash: string;
  path: string;
  size: number;
  modifiedAt: Date | null;
  documentKey?: string;
}

/**
 * why: Postgres `IN` lists are fine at thousands; chunked so a giant folder
 * still is.
 */
const CHUNK = 1_000;

function chunks<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += CHUNK) out.push(values.slice(i, i + CHUNK));
  return out;
}

export async function findProcessedByPath(
  shareId: string,
  paths: string[]
): Promise<Map<string, ProcessedFileRow>> {
  const found = new Map<string, ProcessedFileRow>();
  for (const chunk of chunks(paths)) {
    if (chunk.length === 0) continue;
    const rows = await getDataStore().batchJobs.findProcessedByPath(shareId, chunk);
    for (const row of rows) found.set(row.path, row);
  }
  return found;
}

export async function findProcessedHashes(shareId: string, hashes: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (const chunk of chunks([...new Set(hashes)])) {
    if (chunk.length === 0) continue;
    for (const hash of await getDataStore().batchJobs.findProcessedHashes(shareId, chunk)) {
      known.add(hash);
    }
  }
  return known;
}

/**
 * invariant: both size and modified time must match, and a listing with no
 * modified time cannot be matched at all, so it goes on to be read and hashed.
 * An unsure fast path must fall through to the hash, never skip on a guess.
 */
export function matchesProcessedStat(
  recorded: ProcessedFileRow,
  listed: { size: number | null; modifiedAt: string | Date | null }
): boolean {
  if (listed.size === null || listed.modifiedAt === null) return false;
  if (recorded.modifiedAt === null) return false;
  if (recorded.size !== listed.size) return false;
  const listedAt =
    listed.modifiedAt instanceof Date ? listed.modifiedAt : new Date(listed.modifiedAt);
  if (Number.isNaN(listedAt.getTime())) return false;
  return listedAt.getTime() === recorded.modifiedAt.getTime();
}

export async function recordProcessedFiles(
  shareId: string,
  batchId: string,
  files: ProcessedFileInput[]
): Promise<void> {
  if (files.length === 0) return;
  await getDataStore().batchJobs.recordProcessedFiles(shareId, batchId, files);
}
