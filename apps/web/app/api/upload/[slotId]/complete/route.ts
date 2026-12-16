/**
 * invariant: answered as the one-request path answers: `ok` and a `detail` in
 * words.
 */

import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { deferDigest } from '@/lib/chat/artifact-digest';
import { finishSlotUpload } from '@/lib/uploads/slot-uploads';
import { refusalResponse } from '@/lib/uploads/uploads';
import { bearerOf } from '../bearer';

export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slotId: string }> }
): Promise<Response> {
  const { slotId } = await params;
  const finished = await finishSlotUpload(slotId, bearerOf(request));
  if (!finished.ok) return refusalResponse(finished.refusal);
  const { stored } = finished.val;

  deferDigest(stored.row.ownerSubject, [stored.row], after);
  return NextResponse.json(
    { ok: finished.val.ok, detail: finished.val.detail, transfer: finished.val.transfer },
    { status: finished.val.ok ? 201 : 502 }
  );
}
