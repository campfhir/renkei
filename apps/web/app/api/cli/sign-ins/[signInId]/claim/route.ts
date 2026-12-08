/**
 * The asking machine claims its sign-in (lib/cli/sign-in.ts). It is known
 * by two things no session stands behind: the token it was given when it
 * asked, and the grant — carried to its loopback port by the accepting
 * browser, or typed by the person as the code the page showed. With
 * both, the session and the sealed key are handed over once and taken
 * off the row. A wrong grant from the machine that holds the token
 * counts, and the fifth closes the sign-in.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { CLI_CLAIM_ATTEMPTS_MAX, grantMatches, secretMatches } from '@/lib/cli/sign-in';

type Params = { params: Promise<{ signInId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const body = await readJsonBody(request);
  const store = getDataStore().cliSignIns;
  const row = await store.get(signInId);
  // Without the token this reads as no sign-in at all: nothing to tell a guesser.
  if (!row || !secretMatches(row.machineTokenHash, body.machineToken)) {
    return jsonError(404, 'not_found', 'No such sign-in to claim.');
  }
  if (!row.sessionId || !row.sealedKey || row.deniedAt) {
    return jsonError(409, 'not_accepted', 'That sign-in has not been accepted, or is closed.');
  }
  if (!grantMatches(row, body.grant)) {
    const attempts = row.claimAttempts + 1;
    const closed = attempts >= CLI_CLAIM_ATTEMPTS_MAX;
    await store.recordMiss(row.id, attempts, closed ? new Date() : null);
    return jsonError(
      403,
      closed ? 'closed' : 'wrong_grant',
      closed
        ? 'That was wrong too many times; the sign-in is closed. Run renkei login again.'
        : 'That is not the code the page is showing.'
    );
  }
  await store.consume(row.id, new Date());
  return NextResponse.json({ session: row.sessionId, sealedKey: row.sealedKey });
}
