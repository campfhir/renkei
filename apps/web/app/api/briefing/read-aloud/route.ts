/**
 * The person's briefing as a voice reads it: `{ greeting, script }`. A POST
 * because each one asks a model for a greeting. 409 when there is nothing
 * to read yet: they do not have it read aloud, or the script is being
 * written.
 */

import { NextRequest, NextResponse } from 'next/server';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { spokenBriefing } from '@/lib/briefing/read-aloud';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const LIMITS = {
  perClient: { limit: 10, windowMs: 60_000 },
  global: { limit: 300, windowMs: 60_000 },
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const verdict = checkInboundLimit(`briefing/read-aloud:${session.subject}`, request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'That was pressed a lot just now. Try again in a minute.' },
      { status: 429, headers: { 'retry-after': String(verdict.retryAfterSeconds) } }
    );
  }

  const spoken = await wrapAsync(() => spokenBriefing(session.subject), 'FAILED' as const);
  if (!spoken.ok) {
    logger.error('{actor} asked to hear their briefing, but it could not be read; nothing played', {
      component: 'api/briefing/read-aloud',
      ...who(session),
      cause: spoken.err,
    });
    return NextResponse.json({ error: 'Your briefing could not be read aloud' }, { status: 503 });
  }
  if (!spoken.val) {
    return NextResponse.json(
      { error: 'Your briefing is not ready to be read aloud yet' },
      { status: 409 }
    );
  }
  return NextResponse.json(spoken.val);
}
