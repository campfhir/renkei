/**
 * Start a slot's file in parts: for a file over the direct attachment
 * limit on a slot whose destination takes one (lib/uploads/slot-plan.ts).
 * The slot's bearer claims it, as on the one-request path beside this
 * (../route.ts); the answer is the plan the parts follow.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { startSlotUpload } from '@/lib/uploads/slot-uploads';
import { refusalResponse } from '@/lib/uploads/uploads';
import { bearerOf } from '../bearer';

export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slotId: string }> }
): Promise<Response> {
  const { slotId } = await params;
  const body = await readJsonBody(request);
  const started = await startSlotUpload(slotId, bearerOf(request), body.sizeBytes);
  if (!started.ok) return refusalResponse(started.refusal);
  const { partBytes, partCount, sizeBytes } = started.val;
  return NextResponse.json({ upload: { partBytes, partCount, sizeBytes } }, { status: 201 });
}
