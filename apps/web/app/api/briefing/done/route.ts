/**
 * Mark something on the person's briefing done: `{ title, detail }`, in
 * the words the briefing has for it. The answer is 201 with its id, to put
 * it back by. The agents worker then puts the briefing together again
 * without it, from what was last read.
 */

import { NextRequest, NextResponse } from 'next/server';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { parseDoneItem } from '@renkei/briefing';
import { markDone } from '@/lib/briefing/read';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const item = parseDoneItem(await request.json().catch(() => null));
  if (!item) return NextResponse.json({ error: 'Say what is done: a title' }, { status: 400 });

  const marked = await wrapAsync(() => markDone(session.subject, item), 'FAILED' as const);
  if (!marked.ok || !marked.val) {
    logger.error('{actor} marked something on their briefing done, but it was not saved', {
      component: 'api/briefing/done',
      ...who(session),
      ...(marked.ok ? {} : { cause: marked.err }),
    });
    return NextResponse.json({ error: 'That could not be marked done' }, { status: 503 });
  }
  if (!marked.val.redraft) {
    logger.warn(
      '{actor} marked something on their briefing done; the redraft could not be queued, so it stays crossed off until the next briefing',
      { component: 'api/briefing/done', ...who(session) }
    );
  }
  return NextResponse.json({ id: marked.val.id }, { status: 201 });
}
