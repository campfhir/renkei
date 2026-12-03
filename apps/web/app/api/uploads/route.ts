/**
 * Start an upload in parts (docs/streaming-uploads-design.md). The JSON
 * body names the file (`filename`, `contentType`, `sizeBytes`) and where
 * it goes (`chatId`, `projectId`, `keep`, `mode`), as the one-shot
 * upload's query does; the answer says how to cut it: the part size and
 * the part count.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { startUpload, refusalResponse } from '@/lib/uploads/uploads';

export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const body: unknown = await request.json().catch(() => null);
  const started = await startUpload(ready.context.session, body);
  if (!started.ok) return refusalResponse(started.refusal);
  return NextResponse.json({ upload: started.val }, { status: 201 });
}
