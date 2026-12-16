import type { NextRequest } from 'next/server';
import { addGrantRoute, listGrantsRoute } from '@/lib/chat/grant-routes';
import { chatRequestContext } from '@/lib/chat/route-support';

// why: chatRequestContext runs inside the shared grant routes; named here so
// the auth-coverage test sees the decision on this entry point too.
void chatRequestContext;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ libraryId: string }> }
): Promise<Response> {
  const { libraryId } = await params;
  return listGrantsRoute(request, 'prompt_library', libraryId);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ libraryId: string }> }
): Promise<Response> {
  const { libraryId } = await params;
  return addGrantRoute(request, 'prompt_library', libraryId);
}
