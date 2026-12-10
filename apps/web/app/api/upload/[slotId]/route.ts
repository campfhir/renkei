/**
 * The out-of-band upload endpoint. GET serves a minimal self-contained
 * browser page; POST receives the RAW file bytes for a previously minted
 * slot and forwards them to the slot's destination under the requester's
 * stored grants (lib/upload-executors.ts).
 *
 * Authentication is the slot's opaque bearer in the Authorization header —
 * the slot id in the path is deliberately non-secret. The browser flow
 * carries the token in the URL FRAGMENT (…/{slotId}#token): fragments are
 * never sent to the server, so it appears in no access log; the page's JS
 * lifts it into the Authorization header.
 *
 * A file over the direct attachment limit, on a slot whose destination
 * takes one (lib/uploads/slot-plan.ts), does not come here: the page
 * sends it in parts (./parts, ./complete — lib/uploads/slot-uploads.ts),
 * so no request carries more than a part and nothing is held whole.
 *
 * Single-use is enforced by the claim UPDATE: pending + unexpired +
 * matching hash flips to 'completed' (busy marker) in one statement — a
 * second POST, a wrong token, and an expired slot all read as 410, on
 * purpose indistinguishable.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { claimedUploadSlotOf, hashUploadToken } from '@/lib/mcp-tools/upload-slots';
import { isUuid } from '@/lib/uuid';
import { completeUploadSlot } from '@/lib/upload-executors';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { getOrgSettings } from '@renkei/settings';
import { readableByteSize } from '@/lib/byte-size';
import { slotStreams } from '@/lib/uploads/slot-plan';
import { bearerOf } from './bearer';
import { slotPage } from './slot-page';

async function directLimit(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxAttachmentBytes : 20_971_520;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slotId: string }> }
): Promise<Response> {
  const { slotId } = await params;
  const slot = isUuid(slotId)
    ? await getDataStore()
        .uploadSlots.get(slotId)
        .catch((error: unknown) => {
          logger.error(
            'Someone opened an upload link, but its slot could not be read; the page told them the link was not found: {error}',
            {
              component: 'upload/route',
              slotId,
              error: error instanceof Error ? error.message : String(error),
              stack: error instanceof Error ? error.stack : undefined,
            }
          );
          return null;
        })
    : null;

  // The page renders regardless (a missing slot still explains itself) —
  // but only ever non-secret fields.
  const heading = slot ? `Upload “${slot.filename}”` : 'Upload link not found';
  const note = !slot
    ? 'This upload link does not exist. Request a new one.'
    : slot.status !== 'pending'
      ? `This upload is already ${slot.status}.`
      : slot.expiresAt.getTime() < Date.now()
        ? 'This upload link has expired. Request a new one.'
        : `Pick the file and upload, up to ${readableByteSize(slot.maxBytes)}. The link is single-use.`;
  const disabled = !slot || slot.status !== 'pending';
  // Numbers and a flag only: nothing a person typed reaches the script.
  const config = JSON.stringify({
    max: slot?.maxBytes ?? 0,
    direct: await directLimit(),
    parts: slot ? slotStreams(slot.kind) : false,
  });

  const html = slotPage({ heading, note, disabled, config });
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slotId: string }> }
): Promise<Response> {
  const { slotId } = await params;
  const token = bearerOf(request);
  if (!token) {
    return NextResponse.json(
      { ok: false, detail: 'Send the upload token as: Authorization: Bearer <token>' },
      { status: 401 }
    );
  }

  const store = getDataStore();

  // Atomic claim; the flip to 'completed' doubles as the busy marker (the
  // executor's outcome overwrites result/status detail below, or gives the
  // slot back for another send when the destination refused for now).
  const record = isUuid(slotId)
    ? await store.uploadSlots.claim(slotId, { tokenHash: hashUploadToken(token) })
    : null;
  if (!record) {
    // Wrong token, expired, already used, or no such slot — one answer.
    return NextResponse.json(
      {
        ok: false,
        detail: 'This upload link is not valid (wrong token, expired, or already used).',
      },
      { status: 410 }
    );
  }
  const claimed = claimedUploadSlotOf(record);

  const finish = async (ok: boolean, detail: string, status = 200): Promise<Response> => {
    await store.uploadSlots.finish(claimed.id, { ok, detail });
    return NextResponse.json({ ok, detail }, { status });
  };

  // Stream the body with a hard running-total cap — an oversized upload is
  // refused without buffering the remainder.
  const reader = request.body?.getReader();
  if (!reader) return finish(false, 'The request carried no body.', 400);
  // One request holds the file whole, so it takes no more than a direct
  // attachment whatever the slot was minted for.
  const limit = Math.min(claimed.max_bytes, await directLimit());
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return finish(
        false,
        limit < claimed.max_bytes
          ? `A file over ${readableByteSize(limit)} is sent in parts: open the upload link in a browser.`
          : `The file exceeds this upload's ${readableByteSize(limit)} limit.`,
        413
      );
    }
    chunks.push(value);
  }
  if (total === 0) return finish(false, 'The request body was empty.', 400);
  const bytes = Buffer.concat(chunks);

  const outcome = await completeUploadSlot(claimed, bytes);
  logger[outcome.ok ? 'info' : 'warn'](
    'The upload link {actor} requested for "{filename}" received {bytes} bytes and the file was {status}: {detail}',
    {
      component: 'upload/route',
      ...(await whoIs(claimed.subject)),
      accountId: claimed.account_id,
      slotId: claimed.id,
      kind: claimed.kind,
      filename: claimed.filename,
      bytes: total,
      status: outcome.ok
        ? 'delivered to its destination'
        : outcome.retryable
          ? 'not delivered; the link takes it again until it expires'
          : 'not delivered; the slot is marked failed',
      detail: outcome.detail,
    }
  );
  return NextResponse.json(
    { ok: outcome.ok, detail: outcome.detail },
    { status: outcome.ok ? 200 : 502 }
  );
}
