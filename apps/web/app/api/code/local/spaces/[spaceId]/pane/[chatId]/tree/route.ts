/**
 * A local chat's code pane: one folder of the space, on its owner's own
 * machine, as a repository's `…/tree` answers it (lib/code/local/pane.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { pagePath } from '@/lib/code/local/files';
import { paneTree } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';

export async function GET(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const path = pagePath(request.nextUrl.searchParams.get('path') ?? '');
  if (path === null) return jsonError(400, 'invalid', 'That is not a folder in the space.');
  const listed = await paneTree(ready.target, path);
  if (!listed.ok) return paneError(listed.err);
  return NextResponse.json({ path, entries: listed.val, source: 'checkout', branch: '' });
}
