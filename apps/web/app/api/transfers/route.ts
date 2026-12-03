/**
 * The person's transfers: stored files on their way into a workspace in
 * the background, the newest first (lib/transfers/transfers.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { listTransfers } from '@/lib/transfers/transfers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  return NextResponse.json({ transfers: await listTransfers(ready.context.session.subject) });
}
