/**
 * security: `bytes` are rebuilt from what was understood, never the
 * caller's own bytes where a format allows it.
 *
 * invariant: `reason` is written for the model to act on.
 */

export type BinaryCheck =
  | {
      ok: true;
      bytes: Buffer;
      mediaType: string;
      notes: string[];
      /** invariant: the pixel size, for an image whose header was read; absent otherwise. */
      width?: number;
      height?: number;
    }
  | { ok: false; reason: string };

/** invariant: the decoded size ceiling for a PDF, and for bytes a caller decodes from base64 itself. */
export const BINARY_MAX_BYTES = 1_048_576;

/**
 * why: an image a service generated for the person is large: a 1024-pixel
 * gpt-image PNG is a few MB and a 4K one tens of them. This matches the
 * chat's own artifact limit, past which the file could not be kept anyway.
 */
export const IMAGE_FILE_MAX_BYTES = 25_000_000;

export const IMAGE_MAX_SIDE = 16_384;
export const IMAGE_MAX_PIXELS = 50_000_000;

/** why: the decompressed pixel data of a PNG or TIFF gets room for 4K at 16 bits with alpha. */
export const IMAGE_MAX_RAW_BYTES = 96 * 1024 * 1024;

export function refuse(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}
