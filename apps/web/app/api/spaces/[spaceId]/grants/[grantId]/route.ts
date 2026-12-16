import type { NextRequest } from 'next/server';
import { revokeGrantRoute } from '@/lib/chat/grant-routes';
import { chatRequestContext } from '@/lib/chat/route-support';

// why: the session decision lives in the shared grant routes; see
// ../route.ts.
void chatRequestContext;

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; grantId: string }> }
): Promise<Response> {
  const { spaceId, grantId } = await params;
  return revokeGrantRoute(request, 'space', spaceId, grantId);
}
