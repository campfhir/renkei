/**
 * How a file reaches an upload slot (docs/streaming-uploads-design.md,
 * "Upload slots"). A slot for a destination that takes a file a piece at
 * a time — a network share, a OneDrive or SharePoint folder — may be
 * minted for a file up to the organization's largest upload; every other
 * slot (a Jira attachment, a mail draft: one form post) stays within the
 * direct attachment limit. A file over that limit goes to the store in
 * parts and is copied on from there in the background; a smaller one is
 * one request, forwarded as it arrives.
 */

/** The slot kinds whose destination takes a file in pieces. */
const STREAMING_KINDS: readonly string[] = [
  'fileshare-file',
  'onedrive-document',
  'sharepoint-document',
];

export function slotStreams(kind: string): boolean {
  return STREAMING_KINDS.includes(kind);
}

/** The most a slot of this kind may be minted for. */
export function slotLimit(kind: string, limits: { direct: number; largest: number }): number {
  return slotStreams(kind) ? Math.max(limits.direct, limits.largest) : limits.direct;
}

export type SlotRoute =
  | { how: 'one-request' }
  | { how: 'parts' }
  | { how: 'refused'; why: 'empty' | 'too-large' };

/** What the slot's page does with a file of this size. */
export function slotRoute(
  slot: { kind: string; maxBytes: number },
  sizeBytes: number,
  directLimit: number
): SlotRoute {
  if (sizeBytes <= 0) return { how: 'refused', why: 'empty' };
  if (sizeBytes > slot.maxBytes) return { how: 'refused', why: 'too-large' };
  if (sizeBytes <= directLimit) return { how: 'one-request' };
  return slotStreams(slot.kind) ? { how: 'parts' } : { how: 'refused', why: 'too-large' };
}
