/**
 * invariant: a running job silent for minutes reads as failed (interrupted),
 * so the page's poll always ends (lib/ci/assistant-jobs.ts).
 *
 * security: a job that is not the person's, not this space's, or gone is
 * the same 404.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { readAssistantJob } from '@/lib/ci/assistant-jobs';
import { builderContext } from '@/lib/ci/pipeline-builder-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; jobId: string }> }
): Promise<Response> {
  const { spaceId, jobId } = await params;
  const found = await builderContext(request, spaceId);
  if (!found.ok) return found.response;
  const job = UUID.test(jobId)
    ? await readAssistantJob(found.context.subject, found.context.space.id, jobId, new Date())
    : null;
  if (!job) return jsonError(404, 'not-found', 'That question is not here any more; ask again.');
  return NextResponse.json(job, { headers: { 'cache-control': 'no-store' } });
}
