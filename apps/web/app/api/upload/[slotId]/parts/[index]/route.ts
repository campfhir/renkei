/**
 * One part of a slot's file: raw bytes, exactly as long as the part is,
 * sealed and stored as they arrive. Like a signed-in upload's part
 * (app/api/uploads/[uploadId]/parts/[index]/route.ts) this path is kept
 * out of the request proxy, which would hold the body whole. A part sent
 * again replaces the one before it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { storeSlotPart } from '@/lib/uploads/slot-uploads';
import { refusalResponse } from '@/lib/uploads/uploads';
import { bearerOf } from '../../bearer';

export const runtime = 'nodejs';

type Context = { params: Promise<{ slotId: string; index: string }> };

/** A request body read a chunk at a time; a reader that stops early lets go of it. */
async function* chunksOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function PUT(request: NextRequest, context: Context): Promise<Response> {
  const { slotId, index } = await context.params;
  if (!/^\d{1,5}$/.test(index)) return jsonError(404, 'not-found', 'No such part');
  const declared = request.headers.get('content-length');
  const stored = await storeSlotPart(
    slotId,
    bearerOf(request),
    Number(index),
    declared !== null && /^\d+$/.test(declared) ? Number(declared) : null,
    request.body ? chunksOf(request.body) : null
  );
  if (!stored.ok) return refusalResponse(stored.refusal);
  return NextResponse.json({ part: stored.val.index });
}
