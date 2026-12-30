/**
 * What the thread draws inline for a file it cannot lay out from the raw
 * bytes in the browser: the corner of a workbook's first sheet (or a
 * CSV), or — for a legacy Office file — the text extracted at upload. Same access
 * as the download (whoever may read the chat or space); JSON only, so
 * nothing here is ever rendered as markup.
 */

import { fetchCopyAgain } from '@/lib/chat/artifact-save-back';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readBytesError } from '@/lib/chat/route-support';
import { getAttachment, getAttachmentText, readAttachmentBytes } from '@/lib/chat/attachments';
import { attachmentCipherFor } from '@/lib/chat/artifact-access';
import { extensionOf, previewKind } from '@/lib/chat/preview-kind';
import { sheetFromCsv, sheetFromXlsx } from '@/lib/chat/sheet-preview';

export const runtime = 'nodejs';

/** Enough of a long text to see what it is; the download has the rest. */
const MAX_TEXT_CHARS = 20_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> }
): Promise<Response> {
  const { attachmentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const row = await getAttachment(attachmentId);
  const cipher = row ? await attachmentCipherFor(session.subject, row) : null;
  if (!row || !cipher) {
    return jsonError(404, 'not-found', 'No such file');
  }
  const headers = { 'Cache-Control': 'private, no-store' };
  const kind = previewKind(row);

  if (kind === 'sheet') {
    let object = await readAttachmentBytes(row, cipher);
    // The copy of a SharePoint or OneDrive file in an archived chat is gone: fetched again.
    if (!object.ok && object.err.type === 'NOT_FOUND') {
      const again = await fetchCopyAgain(session.subject, row.id);
      if (again) object = await readAttachmentBytes(again.row, again.cipher);
    }
    if (!object.ok) return readBytesError(object.err.type);
    const csv = row.contentType === 'text/csv' || extensionOf(row.filename) === 'csv';
    try {
      const sheet = csv
        ? sheetFromCsv(new TextDecoder().decode(object.val), row.filename)
        : await sheetFromXlsx(object.val);
      if (!sheet) return jsonError(422, 'empty', 'The workbook has no sheets.');
      return NextResponse.json({ kind: 'sheet', sheet }, { headers });
    } catch {
      return jsonError(422, 'unreadable', 'The workbook could not be read.');
    }
  }

  if (kind === 'extract') {
    const text = await getAttachmentText(row.id, cipher);
    if (text === null) return jsonError(422, 'no-text', 'No text was extracted from this file.');
    return NextResponse.json(
      {
        kind: 'extract',
        text: text.slice(0, MAX_TEXT_CHARS),
        truncated: text.length > MAX_TEXT_CHARS,
      },
      { headers }
    );
  }

  return jsonError(415, 'no-preview', 'This file is shown from its own bytes, or not at all.');
}
