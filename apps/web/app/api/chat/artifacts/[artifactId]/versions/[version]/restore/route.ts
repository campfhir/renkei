import type { NextRequest } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { restoreVersionRoute } from '@/lib/chat/artifact-routes';

// chatRequestContext runs inside the shared artifact routes; named here so
// the auth-coverage test sees the decision on this entry point too.
void chatRequestContext;

export const runtime = 'nodejs';

type Params = { params: Promise<{ artifactId: string; version: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { artifactId, version } = await params;
  return restoreVersionRoute(request, artifactId, version);
}
