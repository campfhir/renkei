/**
 * Where a local chat's repository stands, on its owner's machine: the
 * branch, its upstream and how far ahead or behind, origin, and the
 * changed files (lib/code/local/pane.ts). `repo` false is a folder with
 * no git. Read again whenever the machine says the folder changed.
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
