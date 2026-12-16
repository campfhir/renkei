/**
 * invariant: the allowance is a level, not a meter: what counts is what a
 * person owns now plus what their open uploads have declared, so deleting a
 * file or giving an upload up makes room at once
 * (docs/streaming-uploads-design.md, "Storage allowance").
 */

import { readableByteSize } from '@/lib/byte-size';

export interface StorageUse {
  /** invariant: the files the person owns. */
  usedBytes: number;
  /** invariant: what their uploads and copies still on their way have declared. */
  reservedBytes: number;
  /** invariant: the organization's allowance per person; 0 is no limit. */
  quotaBytes: number;
}

/** invariant: never below nothing; null where there is no limit. */
export function roomLeft(use: StorageUse): number | null {
  if (use.quotaBytes <= 0) return null;
  return Math.max(0, use.quotaBytes - use.usedBytes - use.reservedBytes);
}

export function fits(use: StorageUse, sizeBytes: number): boolean {
  const room = roomLeft(use);
  return room === null || sizeBytes <= room;
}

export function overAllowance(use: StorageUse, sizeBytes: number, whose = 'you have'): string {
  const room = roomLeft(use) ?? 0;
  const left = room === 0 ? 'no room' : `${readableByteSize(room)}`;
  return `The file is ${readableByteSize(sizeBytes)} and ${whose} ${left} left of ${readableByteSize(use.quotaBytes)}. Deleting files under Artifacts makes room.`;
}

/**
 * example: "12.4 GB of 100 GB", what the Artifacts page shows; the size alone
 * where there is no limit.
 */
export function usageWords(use: StorageUse): string {
  const used = readableByteSize(use.usedBytes);
  return use.quotaBytes > 0 ? `${used} of ${readableByteSize(use.quotaBytes)}` : used;
}

/** invariant: at nine tenths of the allowance the page says so in amber. */
export function nearlyFull(use: StorageUse): boolean {
  return use.quotaBytes > 0 && use.usedBytes + use.reservedBytes >= use.quotaBytes * 0.9;
}
