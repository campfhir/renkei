/** Put back something the person marked done on their briefing. */

import { NextRequest, NextResponse } from 'next/server';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { putBack } from '@/lib/briefing/read';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ doneId: string }> }
): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const { doneId } = await params;
  if (!ID.test(doneId))
    return NextResponse.json({ error: 'Nothing done by that id' }, { status: 404 });

  const back = await wrapAsync(() => putBack(session.subject, doneId), 'FAILED' as const);
  if (!back.ok) {
    logger.error('{actor} put something back on their briefing, but it was not saved', {
      component: 'api/briefing/done',
      ...who(session),
      cause: back.err,
    });
    return NextResponse.json({ error: 'That could not be put back' }, { status: 503 });
  }
  return back.val
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: 'Nothing done by that id' }, { status: 404 });
}
