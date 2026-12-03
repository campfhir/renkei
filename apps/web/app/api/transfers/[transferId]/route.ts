/**
 * One transfer: GET says how far it has got; POST `{ action }` pauses,
 * resumes or cancels it (lib/transfers/transfers.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { who } from '@/lib/log-actor';
import { refusalResponse } from '@/lib/uploads/uploads';
import { actOnTransfer, getTransfer } from '@/lib/transfers/transfers';
import { isTransferAction } from '@/lib/transfers/transfers.model';

export const runtime = 'nodejs';

type Context = { params: Promise<{ transferId: string }> };

export async function GET(request: NextRequest, context: Context): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { transferId } = await context.params;
  const transfer = await getTransfer(ready.context.session.subject, transferId);
  if (!transfer.ok) return refusalResponse(transfer.refusal);
  return NextResponse.json({ transfer: transfer.val });
}

export async function POST(request: NextRequest, context: Context): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const { transferId } = await context.params;
  const body = await readJsonBody(request);
  const action = body.action;
  if (!isTransferAction(action)) {
    return jsonError(400, 'invalid', 'action is pause, resume or cancel.');
  }
  const acted = await actOnTransfer(who(session), transferId, action);
  if (!acted.ok) return refusalResponse(acted.refusal);
  return NextResponse.json({ transfer: acted.val });
}
