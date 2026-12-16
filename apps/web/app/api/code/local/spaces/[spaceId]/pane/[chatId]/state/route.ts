/**
 * invariant: `repo` false is a folder with no git.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { paneState } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';

export async function GET(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const state = await paneState(ready.target);
  if (!state.ok) return paneError(state.err);
  return NextResponse.json(state.val);
}
