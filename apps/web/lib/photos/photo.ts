/**
 * A bot's photo and a person's, as the pages and the routes agree on them:
 * what a photo may be, how large, where it is fetched from, and how a
 * picture of any shape becomes the square that is kept.
 *
 * A face is drawn at 24 to 48 pixels and never larger than the dialog
 * that sets it, so the browser crops the chosen picture to its middle
 * square and shrinks it to PHOTO_SIDE before sending it
 * (components/photo-dialog.tsx). The server keeps what it is sent and
 * only checks it: a picture by its own bytes, and small.
 *
 * Pure: the routes, the faces and the dialog all read it.
 */

/** The side, in pixels, of the square a photo is shrunk to before it is sent. */
export const PHOTO_SIDE = 256;

/** The most a photo may weigh once shrunk. A 256-pixel square is a few tens of kilobytes. */
export const MAX_PHOTO_BYTES = 256 * 1024;

/** What a photo may be. No SVG: a face is a photograph, and an SVG is a document. */
export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

/** The photo type this is, or null for any other kind of file. */
export function photoTypeOf(contentType: string | null): PhotoType | null {
  return PHOTO_TYPES.find((type) => type === contentType) ?? null;
}

export type PhotoKind = 'agent' | 'person';

/** How the page's list of photos names one owner (components/photos.tsx). */
export function photoKey(kind: PhotoKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Where a photo is fetched from. The version is when it was last set, so
 * a new photo has a new address and the browser's kept copy of the old
 * one is never shown for it.
 */
export function photoAddress(kind: PhotoKind, id: string, version: string): string {
  const path =
    kind === 'agent'
      ? `/api/agents/${encodeURIComponent(id)}/photo`
      : `/api/people/${encodeURIComponent(id)}/photo`;
  return `${path}?v=${encodeURIComponent(version)}`;
}

export interface Crop {
  /** The left and top of the square taken from the picture. */
  x: number;
  y: number;
  /** The square's side, in the picture's own pixels. */
  side: number;
}

/**
 * The square taken from a picture: its middle, as large as fits. A wide
 * picture loses its sides and a tall one its top and bottom, evenly.
 */
export function squareCrop(width: number, height: number): Crop {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/** "Ada Lovelace" is "AL"; one word, or an email, is its first letter. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
}
