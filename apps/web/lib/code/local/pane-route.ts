/**
 * What every route of a local chat's code pane does first (pane.ts):
 * the ids are ids, the person is signed in, and the call is theirs. The
 * chat's ownership is checked with the call itself.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import type { Session } from '@/lib/session';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { isUuid } from '@/lib/uuid';
import type { FilesRefusal } from './files-parse';
import type { PaneTarget } from './pane';

export type PaneParams = { params: Promise<{ spaceId: string; chatId: string }> };

export async function paneRequest(
  request: NextRequest,
  { params }: PaneParams
): Promise<
  { ok: true; target: PaneTarget; session: Session } | { ok: false; response: NextResponse }
> {
  const { spaceId, chatId } = await params;
  if (!isUuid(spaceId) || !isUuid(chatId)) {
    return { ok: false, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  }
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready;
  const { session } = ready.context;
  return { ok: true, session, target: { subject: session.subject, spaceId, chatId } };
}

/** A refusal as the pane reads one: `{ error, code }` with its status. */
export function paneError(err: FilesRefusal): NextResponse {
  return jsonError(err.status, err.code, err.message);
}
