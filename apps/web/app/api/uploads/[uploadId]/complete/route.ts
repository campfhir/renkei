/**
 * Complete an upload in parts: with every part in, the file appears in
 * the store whole and becomes an artifact, answered as the one-shot
 * upload answers (`attachment`, and `attached` for a project).
 */

import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { deferDigest } from '@/lib/chat/artifact-digest';
import { completeUpload, refusalResponse } from '@/lib/uploads/uploads';

export const runtime = 'nodejs';

type Context = { params: Promise<{ uploadId: string }> };

export async function POST(request: NextRequest, context: Context): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const { uploadId } = await context.params;
  const completed = await completeUpload(session, uploadId);
  if (!completed.ok) return refusalResponse(completed.refusal);
  // The summary and keywords for the search index, asked for after the reply.
  deferDigest(session.subject, [completed.val.row], after);
  return NextResponse.json(
    { attachment: completed.val.attachment, attached: completed.val.attached },
    { status: 201 }
  );
}
