/**
 * One part of an upload: raw bytes, exactly as long as the part is (the
 * part size, or what is left for the last one). The body is sealed and
 * stored as it arrives and is never held whole, which is why this path
 * is kept out of the request proxy (`proxy.ts`): the proxy buffers the
 * body of every request it runs on. A part sent again replaces the one
 * before it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { storePart, refusalResponse } from '@/lib/uploads/uploads';

export const runtime = 'nodejs';

type Context = { params: Promise<{ uploadId: string; index: string }> };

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
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { uploadId, index } = await context.params;
  if (!/^\d{1,5}$/.test(index)) return jsonError(404, 'not-found', 'No such part');
  const declared = request.headers.get('content-length');
  const stored = await storePart(
    ready.context.session,
    uploadId,
    Number(index),
    declared !== null && /^\d+$/.test(declared) ? Number(declared) : null,
    request.body ? chunksOf(request.body) : null
  );
  if (!stored.ok) return refusalResponse(stored.refusal);
  return NextResponse.json({ part: stored.val.index });
}
