/**
 * The storage allowance: how much one person's files may add up to
 * (docs/streaming-uploads-design.md, "Storage allowance"). It is a
 * level, not a meter: what counts is what they own now plus what their
 * open uploads have declared, so deleting a file or giving an upload up
 * makes room at once. This says whether a new file fits and puts the
 * numbers in words; storage-use.ts reads them.
 */

import { readableByteSize } from '@/lib/byte-size';

export interface StorageUse {
  /** The files the person owns. */
  usedBytes: number;
  /** What their uploads and copies still on their way have declared. */
  reservedBytes: number;
  /** The organization's allowance per person; 0 is no limit. */
  quotaBytes: number;
}

/** The room left for new files, never below nothing; null where there is no limit. */
export function roomLeft(use: StorageUse): number | null {
  if (use.quotaBytes <= 0) return null;
  return Math.max(0, use.quotaBytes - use.usedBytes - use.reservedBytes);
}

/** Whether a file of this size may be added. */
export function fits(use: StorageUse, sizeBytes: number): boolean {
  const room = roomLeft(use);
  return room === null || sizeBytes <= room;
}

/** Why a file was refused, with how much room there is and how to make more. */
export function overAllowance(use: StorageUse, sizeBytes: number, whose = 'you have'): string {
  const room = roomLeft(use) ?? 0;
  const left = room === 0 ? 'no room' : `${readableByteSize(room)}`;
  return `The file is ${readableByteSize(sizeBytes)} and ${whose} ${left} left of ${readableByteSize(use.quotaBytes)}. Deleting files under Artifacts makes room.`;
}

/** "12.4 GB of 100 GB": what the Artifacts page shows; the size alone where there is no limit. */
export function usageWords(use: StorageUse): string {
  const used = readableByteSize(use.usedBytes);
  return use.quotaBytes > 0 ? `${used} of ${readableByteSize(use.quotaBytes)}` : used;
}

/** At nine tenths of the allowance the page says so in amber. */
export function nearlyFull(use: StorageUse): boolean {
  return use.quotaBytes > 0 && use.usedBytes + use.reservedBytes >= use.quotaBytes * 0.9;
}
