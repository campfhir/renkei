/**
 * A machine asks to be signed in (lib/cli/sign-in.ts). Nobody is signed
 * in on it yet, so this route takes no session: it only makes a row that
 * waits for a signed-in person to accept it on its page.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import {
  CLI_SIGN_INS_OPEN_MAX,
  CLI_SIGN_IN_TTL_MS,
  machineCallbackPort,
  machineLabel,
  machinePublicKey,
  newSecret,
} from '@/lib/cli/sign-in';

export async function POST(request: NextRequest): Promise<Response> {
  const body = await readJsonBody(request);
  const publicKey = machinePublicKey(body.publicKey);
  if (!publicKey) return jsonError(400, 'bad_request', 'A machine public key is 32 bytes.');
  const callbackPort = machineCallbackPort(body.callbackPort);
  if (!callbackPort) {
    return jsonError(
      400,
      'bad_request',
      'A sign-in names the loopback port the machine listens on.'
    );
  }
  const store = getDataStore().cliSignIns;
  const now = new Date();
  await store.purgeBefore(now);
  if ((await store.countOpen(now)) >= CLI_SIGN_INS_OPEN_MAX) {
    return jsonError(
      429,
      'rate_limited',
      'Too many sign-ins are waiting to be accepted; try again in a few minutes.'
    );
  }
  const token = newSecret();
  const made = await store.create({
    machineTokenHash: token.hash,
    publicKey: publicKey.toString('base64'),
    label: machineLabel(body.label),
    callbackPort,
    expiresAt: new Date(now.getTime() + CLI_SIGN_IN_TTL_MS),
  });
  return NextResponse.json(
    { id: made.id, machineToken: token.secret, expiresAt: made.expiresAt.toISOString() },
    { status: 201 }
  );
}
