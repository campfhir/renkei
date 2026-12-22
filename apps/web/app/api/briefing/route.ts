/**
 * One person's Home briefing: the latest one and its state. Strictly their
 * own: the subject comes from the session and never from the request.
 */

import { NextRequest, NextResponse } from 'next/server';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { readBriefing } from '@/lib/briefing/read';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const briefing = await wrapAsync(() => readBriefing(session.subject), 'READ_FAILED' as const);
  if (!briefing.ok) {
    logger.error("{actor}'s briefing could not be read; Home shows none", {
      component: 'api/briefing',
      ...who(session),
      cause: briefing.err,
    });
    return NextResponse.json({ error: 'The briefing could not be read' }, { status: 500 });
  }
  const { document, ...state } = briefing.val;
  if (!document) return NextResponse.json({ ...state, document });
  // The script is for a voice (./read-aloud), and no part of the page.
  const { spoken: _spoken, ...drawn } = document;
  return NextResponse.json({ ...state, document: drawn });
}
