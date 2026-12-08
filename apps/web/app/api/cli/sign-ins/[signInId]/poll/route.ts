/**
 * The asking machine, waiting for its answer (lib/cli/sign-in.ts). It is
 * known by the token it was given when it asked, not by a session. Once
 * accepted, the session and the sealed key are handed over once and
 * taken off the row.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { cliSignInState, pollTokenMatches } from '@/lib/cli/sign-in';

type Params = { params: Promise<{ signInId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const body = await readJsonBody(request);
  const store = getDataStore().cliSignIns;
  const row = await store.get(signInId);
  // A wrong token reads as no sign-in at all: nothing to tell a guesser.
  if (!row || !pollTokenMatches(row, body.pollToken)) {
    return jsonError(404, 'not_found', 'No such sign-in.');
  }
  const state = cliSignInState(row, new Date());
  if (state !== 'accepted') return NextResponse.json({ state });
  if (!row.sessionId || !row.sealedKey) {
    return jsonError(404, 'not_found', 'That sign-in was already handed over.');
  }
  await store.consume(row.id, new Date());
  return NextResponse.json({ state, session: row.sessionId, sealedKey: row.sealedKey });
}
