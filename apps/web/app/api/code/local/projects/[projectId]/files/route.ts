/**
 * One folder of a local code project, listed on the viewer's own machine
 * for the project page's Files tab (lib/code/local/files.ts). `?path=` is
 * relative to the project's folder; empty for the folder itself. 409
 * `machine-offline` while no machine of theirs is connected.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { listFolder, pagePath } from '@/lib/code/local/files';
import { isUuid } from '@/lib/uuid';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  if (!isUuid(projectId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const path = pagePath(request.nextUrl.searchParams.get('path') ?? '');
  if (path === null) return jsonError(400, 'invalid', 'That is not a path in the project.');
  const listed = await listFolder(ready.context.session.subject, projectId, path);
  if (!listed.ok) return jsonError(listed.err.status, listed.err.code, listed.err.message);
  return NextResponse.json({ path, entries: listed.val });
}
