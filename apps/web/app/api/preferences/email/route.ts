/**
 * Your own email, proven yours (lib/email-verification.ts).
 *
 *   GET            → { email, verified, canSend }
 *   POST { email } → { sent: true }                       a code is mailed to the address
 *   PUT  { code }  → { email, verified: true, canSend }   the code typed back
 *
 * For anyone signed in: proving an address is what someone who may do
 * nothing else yet is here for.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import {
  CODE_MINUTES,
  confirmEmailCode,
  emailStatus,
  sendEmailCode,
  type CodeChecked,
  type CodeSent,
} from '@/lib/email-verification';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { getSessionFromCookies } from '@/lib/session';

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
const component = 'preferences/email';

const NOT_SENT: Record<Exclude<CodeSent, 'sent'>, [number, string]> = {
  invalid: [400, 'Enter an email address.'],
  taken: [409, 'That address is someone else’s.'],
  wait: [429, 'A code was just sent. Wait a minute before asking for another.'],
  unavailable: [503, 'A code cannot be sent right now. Ask an administrator to verify your email.'],
};

const NOT_VERIFIED: Record<Exclude<CodeChecked, 'verified'>, [number, string]> = {
  wrong: [400, 'That code is not right.'],
  over: [
    410,
    `That code is no longer good. Codes last ${CODE_MINUTES} minutes; ask for a new one.`,
  ],
  taken: [409, 'That address is someone else’s.'],
};

export async function GET(): Promise<NextResponse> {
  const session = await getSessionFromCookies();
  if (!session) return refuse(401, 'Unauthorized');
  return NextResponse.json(await emailStatus(session.subject));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromCookies();
  if (!session) return refuse(401, 'Unauthorized');
  const body = recordOrNull(await request.json().catch(() => null));
  if (!isString(body?.email)) return refuse(400, 'Enter an email address.');
  const sent = await sendEmailCode(session.subject, body.email, new Date());
  if (sent === 'sent') {
    logger.info('{actor} asked for a code to prove {address} is theirs; one was mailed', {
      component,
      ...who(session),
      address: body.email.trim(),
    });
    return NextResponse.json({ sent: true });
  }
  logger.warn('{actor} asked for a code to prove {address} is theirs ({reason}); none was sent', {
    component,
    ...who(session),
    address: body.email.trim(),
    reason: sent,
  });
  return refuse(...NOT_SENT[sent]);
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromCookies();
  if (!session) return refuse(401, 'Unauthorized');
  const body = recordOrNull(await request.json().catch(() => null));
  if (!isString(body?.code)) return refuse(400, 'Enter the code.');
  const checked = await confirmEmailCode(session.subject, body.code, new Date());
  if (checked !== 'verified') {
    logger.warn('{actor} typed a code for their email ({reason}); the address was not verified', {
      component,
      ...who(session),
      reason: checked,
    });
    return refuse(...NOT_VERIFIED[checked]);
  }
  const status = await emailStatus(session.subject);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'email.verified',
    details: { email: status.email, by: 'a mailed code' },
  });
  logger.info('{actor} verified {address} as their email', {
    component,
    ...who(session),
    address: status.email,
  });
  return NextResponse.json(status);
}
