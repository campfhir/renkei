/**
 * Which desktop app opens a file by an address, and the address it is
 * handed. Word, Excel and PowerPoint register an address scheme each
 * (`ms-word:` and the like): a browser sent to one starts the app, which
 * fetches the file itself from the address that follows (open-link.ts
 * makes one it can fetch). Pure, for the browser and the server both.
 */

/** The desktop app that opens a kind of file by an address, and what it calls the file's type. */
const OFFICE: Record<string, { scheme: string; contentType: string }> = {
  docx: {
    scheme: 'ms-word',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  doc: { scheme: 'ms-word', contentType: 'application/msword' },
  rtf: { scheme: 'ms-word', contentType: 'application/rtf' },
  xlsx: {
    scheme: 'ms-excel',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  xls: { scheme: 'ms-excel', contentType: 'application/vnd.ms-excel' },
  csv: { scheme: 'ms-excel', contentType: 'text/csv' },
  pptx: {
    scheme: 'ms-powerpoint',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  ppt: { scheme: 'ms-powerpoint', contentType: 'application/vnd.ms-powerpoint' },
};

const extensionOf = (filename: string): string =>
  filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();

/** The app's address scheme for a file, by its name; null for a file no such app opens. */
export function officeScheme(filename: string): string | null {
  return OFFICE[extensionOf(filename)]?.scheme ?? null;
}

export function officeContentType(filename: string): string | null {
  return OFFICE[extensionOf(filename)]?.contentType ?? null;
}

/**
 * What the browser is sent to so the app opens the file: the scheme, the
 * command to open for editing, and the file's address. `fileUrl` is whole
 * (`https://…`); a `|` in it would end the address early, so it is escaped.
 */
export function officeUri(scheme: string, fileUrl: string): string {
  return `${scheme}:ofe|u|${fileUrl.replace(/\|/g, '%7C')}`;
}

/** The path the app fetches the file from: its name last, as the app reads the type from it. */
export function openLinkPath(token: string, filename: string): string {
  return `/api/open/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
}
