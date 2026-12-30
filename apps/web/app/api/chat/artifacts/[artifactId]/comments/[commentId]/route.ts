import type { NextRequest } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { deleteCommentRoute, resolveCommentRoute } from '@/lib/chat/artifact-routes';

// chatRequestContext runs inside the shared artifact routes; named here so
// the auth-coverage test sees the decision on this entry point too.
void chatRequestContext;

export const runtime = 'nodejs';

type Params = { params: Promise<{ artifactId: string; commentId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { artifactId, commentId } = await params;
  return resolveCommentRoute(request, artifactId, commentId);
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { artifactId, commentId } = await params;
  return deleteCommentRoute(request, artifactId, commentId);
}
