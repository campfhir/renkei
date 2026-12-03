/**
 * One upload in parts: GET says which parts are in (what an uploader
 * resuming after a break asks first), DELETE gives the upload up.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { abandonUpload, uploadStatus, refusalResponse } from '@/lib/uploads/uploads';

export const runtime = 'nodejs';

type Context = { params: Promise<{ uploadId: string }> };

export async function GET(request: NextRequest, context: Context): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { uploadId } = await context.params;
  const status = await uploadStatus(ready.context.session, uploadId);
  if (!status.ok) return refusalResponse(status.refusal);
  return NextResponse.json({ upload: status.val });
}

export async function DELETE(request: NextRequest, context: Context): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { uploadId } = await context.params;
  const abandoned = await abandonUpload(ready.context.session, uploadId);
  if (!abandoned.ok) return refusalResponse(abandoned.refusal);
  return NextResponse.json({ ok: true });
}
