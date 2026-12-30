/**
 * The kinds of file the panel beside the chat shows as they are, with
 * nothing to change in them yet: a picture, and a PDF's pages. A kind the
 * editor changes is `editableKind`'s (@renkei/document-edit); any other
 * is shown as unsupported, with its download.
 */

export type ViewKind = 'image' | 'pdf';

const BY_EXTENSION: Record<string, ViewKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  pdf: 'pdf',
};

export function viewKind(filename: string): ViewKind | null {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return null;
  return BY_EXTENSION[filename.slice(dot + 1).toLowerCase()] ?? null;
}
