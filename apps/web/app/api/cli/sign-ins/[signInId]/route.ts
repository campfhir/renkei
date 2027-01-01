/**
 * One CLI sign-in, from the signed-in person's side (lib/cli/sign-in.ts):
 * GET says which machine asks, POST accepts it with the person's user key
 * sealed to the machine's public key, DELETE denies it. Accepting and
 * denying answer `redirect`: the machine's loopback port, where the page
 * sends the browser so the machine hears at once. A machine with no such
 * port is answered `code` on accepting instead: the page shows it and
 * the person types it into the terminal.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { cliSignInState, machineCallbackUrl, machineCode, newGrant } from '@/lib/cli/sign-in';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { SESSION_TTL_SECONDS, createSession, destroySession } from '@/lib/session';

type Params = { params: Promise<{ signInId: string }> };

const GONE = 'That sign-in is gone or already answered.';

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const row = await getDataStore().cliSignIns.get(signInId);
  if (!row) return jsonError(404, 'not_found', 'No such sign-in.');
  return NextResponse.json({
    state: cliSignInState(row, new Date()),
    label: row.label,
    code: machineCode(row.publicKey),
    publicKey: row.publicKey,
    createdAt: row.createdAt.toISOString(),
  });
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const sealedKey = typeof body.sealedKey === 'string' ? body.sealedKey : '';
  if (!sealedKey.startsWith('sbox1:') || sealedKey.length > 4096) {
    return jsonError(400, 'bad_request', 'Accepting must carry a sealed key.');
  }
  const store = getDataStore().cliSignIns;
  const row = await store.get(signInId);
  if (!row || cliSignInState(row, new Date()) !== 'waiting') {
    return jsonError(404, 'not_found', GONE);
  }
  const made = await createSession(
    session.subject,
    session.roles,
    SESSION_TTL_SECONDS,
    session.areas
  );
  if (!made.ok) return jsonError(500, 'session', 'The machine could not be signed in.');
  const grant = newGrant(row);
  const accepted = await store.accept(
    row.id,
    { subject: session.subject, sessionId: made.val.id, sealedKey, grantHash: grant.hash },
    new Date()
  );
  if (accepted === 0) {
    // Somebody answered it in between: the session just made is nobody's.
    await destroySession(made.val.id);
    return jsonError(404, 'not_found', GONE);
  }
  logger.info('{actor} signed the Renkei CLI in on the machine "{machine}" (key code {code})', {
    component: 'api/cli/sign-ins',
    ...who(session),
    machine: row.label,
    code: machineCode(row.publicKey),
    signInId: row.id,
  });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'cli.sign-in-accepted',
    targetKind: 'machine',
    targetLabel: row.label,
    details: { signInId: row.id, code: machineCode(row.publicKey) },
  });
  const redirect = machineCallbackUrl(row, { accepted: grant.secret });
  return NextResponse.json(redirect ? { ok: true, redirect } : { ok: true, code: grant.secret });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { signInId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const store = getDataStore().cliSignIns;
  const row = await store.get(signInId);
  if (row && (await store.deny(row.id, new Date())) > 0) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'cli.sign-in-denied',
      targetKind: 'machine',
      targetLabel: row.label,
      details: { signInId: row.id },
    });
    const redirect = machineCallbackUrl(row, 'denied');
    return NextResponse.json(redirect ? { ok: true, redirect } : { ok: true });
  }
  return NextResponse.json({ ok: true });
}
