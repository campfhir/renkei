/**
 * why: a face is drawn at 24 to 48 pixels and never larger than the dialog
 * that sets it, so the browser crops the chosen picture to its middle
 * square and shrinks it to PHOTO_SIDE before sending it
 * (components/photo-dialog.tsx). The server keeps what it is sent and
 * only checks it: a picture by its own bytes, and small.
 *
 * invariant: pure: the routes, the faces and the dialog all read it.
 */

/** invariant: in pixels, the side of the square a photo is shrunk to before it is sent. */
export const PHOTO_SIDE = 256;

/** why: a 256-pixel square is a few tens of kilobytes. */
export const MAX_PHOTO_BYTES = 256 * 1024;

/** why: no SVG: a face is a photograph, and an SVG is a document. */
export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

export function photoTypeOf(contentType: string | null): PhotoType | null {
  return PHOTO_TYPES.find((type) => type === contentType) ?? null;
}

export type PhotoKind = 'agent' | 'person';

/** invariant: how the page's list of photos names one owner (components/photos.tsx). */
export function photoKey(kind: PhotoKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * why: the version is when the photo was last set, so a new photo has a new
 * address and the browser's kept copy of the old one is never shown for it.
 */
export function photoAddress(kind: PhotoKind, id: string, version: string): string {
  const path =
    kind === 'agent'
      ? `/api/agents/${encodeURIComponent(id)}/photo`
      : `/api/people/${encodeURIComponent(id)}/photo`;
  return `${path}?v=${encodeURIComponent(version)}`;
}

export interface Crop {
  x: number;
  y: number;
  /** invariant: in the picture's own pixels. */
  side: number;
}

/**
 * invariant: the middle of the picture, as large as fits. A wide picture
 * loses its sides and a tall one its top and bottom, evenly.
 */
export function squareCrop(width: number, height: number): Crop {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/** example: "Ada Lovelace" is "AL"; one word, or an email, is its first letter. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[words.length - 1].charAt(0)).toUpperCase();
}
