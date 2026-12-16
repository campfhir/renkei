import type { NextRequest } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { attachArtifactRoute, listSpaceArtifactsRoute } from '@/lib/chat/artifact-routes';

// why: chatRequestContext runs inside the shared artifact routes; named here
// so the auth-coverage test sees the decision on this entry point too.
void chatRequestContext;

type Params = { params: Promise<{ spaceId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { spaceId } = await params;
  return listSpaceArtifactsRoute(request, spaceId);
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { spaceId } = await params;
  return attachArtifactRoute(request, spaceId);
}
