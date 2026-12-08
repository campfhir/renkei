/**
 * The asking machine claims its sign-in (lib/cli/sign-in.ts). It is known
 * by two things no session stands behind: the token it was given when it
 * asked, and the grant the accepting browser carried to its loopback
 * port. With both, the session and the sealed key are handed over once
 * and taken off the row.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { secretMatches } from '@/lib/cli/sign-in';

type Params = { params: Promise<{ signInId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const body = await readJsonBody(request);
  const store = getDataStore().cliSignIns;
  const row = await store.get(signInId);
  // Anything that does not fit reads as no sign-in at all: nothing to tell a guesser.
  if (
    !row ||
    !row.sessionId ||
    !row.sealedKey ||
    !secretMatches(row.machineTokenHash, body.machineToken) ||
    !secretMatches(row.grantHash, body.grant)
  ) {
    return jsonError(404, 'not_found', 'No such sign-in to claim.');
  }
  await store.consume(row.id, new Date());
  return NextResponse.json({ session: row.sessionId, sealedKey: row.sealedKey });
}
