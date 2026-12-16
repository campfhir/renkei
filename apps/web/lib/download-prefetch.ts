/**
 * why: an iOS home-screen app needs the bytes in hand before the share sheet
 * may open, so a download link (components/download-link.tsx) fetches the file
 * ahead of a tap and sends this header.
 *
 * invariant: a route whose download is an audit event audits the fetch ahead as
 * prepared (the bytes reached the device; whether they were kept is not known).
 * The link reports the tap itself with a POST to the same address, which is
 * audited as the export.
 */
export const DOWNLOAD_PREFETCH_HEADER = 'x-renkei-prefetch';

export function isDownloadPrefetch(request: Request): boolean {
  return request.headers.get(DOWNLOAD_PREFETCH_HEADER) === '1';
}
