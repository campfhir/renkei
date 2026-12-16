import { getDataStore } from '@renkei/db';
import { labelOf, labelsBySubject } from './org-usage';
import type { UsageWindow } from './user-utilization';
import type { ImageUserRow } from './image-window';

export interface ImageTotals {
  images: number;
  /** invariant: the size of the files as kept. */
  bytes: number;
  /** vendor: gpt-image reports the tokens it billed, FLUX does not. */
  inputTokens: number;
  outputTokens: number;
}

export const ZERO_IMAGE_TOTALS: ImageTotals = {
  images: 0,
  bytes: 0,
  inputTokens: 0,
  outputTokens: 0,
};

export async function getImageTotals(
  window: UsageWindow,
  ownerSubject: string | null = null
): Promise<ImageTotals> {
  return getDataStore().usage.imageTotals(window, ownerSubject);
}

export async function getImageUsers(window: UsageWindow): Promise<ImageUserRow[]> {
  const [usage, labels] = await Promise.all([
    getDataStore().usage.imageBySubject(window),
    labelsBySubject(),
  ]);
  return usage.map((row) => ({
    subject: row.subject,
    label: labelOf(labels, row.subject),
    images: row.images,
    bytes: row.bytes,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
  }));
}
