/**
 * Ask for a fresh briefing now, for the person asking. The answer is 202:
 * the agents worker writes it, and GET /api/briefing shows it being
 * written and then written. Within the hour of the last one written the
 * answer is 429 and nothing is queued: Home does not offer the button
 * then, so this is a request sent some other way.
 */

import { NextRequest, NextResponse } from 'next/server';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { refreshBriefing } from '@/lib/briefing/read';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const outcome = await wrapAsync(() => refreshBriefing(session.subject), 'FAILED' as const);
  if (outcome.ok && outcome.val === 'off') {
    return NextResponse.json({ error: 'Your briefing is turned off' }, { status: 409 });
  }
  if (outcome.ok && outcome.val === 'too-soon') {
    logger.info(
      '{actor} asked for a fresh briefing within the hour of their last; none was queued',
      { component: 'api/briefing/refresh', ...who(session) }
    );
    return NextResponse.json(
      { error: 'Your briefing was written within the last hour. Ask again later.' },
      { status: 429 }
    );
  }
  if (!outcome.ok || outcome.val === 'unavailable') {
    logger.error(
      '{actor} asked for a fresh briefing, but it could not be queued; none is written',
      {
        component: 'api/briefing/refresh',
        ...who(session),
        ...(outcome.ok ? {} : { cause: outcome.err }),
      }
    );
    return NextResponse.json({ error: 'A fresh briefing could not be started' }, { status: 503 });
  }
  logger.debug('{actor} asked for a fresh briefing; it was queued', {
    component: 'api/briefing/refresh',
    ...who(session),
  });
  return NextResponse.json({ queued: true }, { status: 202 });
}
