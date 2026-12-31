/**
 * The About you conversation (lib/chat/about-chat.ts), for the sheet that
 * shows it: the caller's chat of that kind, made on the first ask, and —
 * with `begin: true` — a new round opened in it, the opening line said for
 * the person so the model speaks first. Everything after goes through the
 * chat's own routes (its view, its turns, its stream), which read the kind
 * off the chat.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isRecord } from '@renkei/guards';
import { openAboutChat } from '@/lib/chat/about-chat';
import { startChatTurn } from '@/lib/chat/start-turn';
import { turnZones } from '@/lib/chat/time-zone';
import { INTERVIEW_OPENER } from '@/lib/context/interview-opener';
import { getOrigin } from '@/lib/get-origin';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

const COMPONENT = 'api/preferences/context/interview';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const begin = isRecord(body) && body.begin === true;
  let chatId: string;
  try {
    chatId = (await openAboutChat(session.subject)).id;
  } catch (error) {
    logger.error(
      '{actor} opened the questions about themselves, but their conversation could not be made; the sheet said so: {error}',
      {
        component: COMPONENT,
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'It could not be opened.' }, { status: 500 });
  }
  if (!begin) return NextResponse.json({ chatId });

  const origin = await getOrigin(request);
  const started = await startChatTurn({
    session: { subject: session.subject, roles: session.roles },
    chatId,
    text: INTERVIEW_OPENER,
    kind: 'note',
    ...(await turnZones(session.subject, isRecord(body) ? body.timeZone : undefined)),
    origin: origin.ok ? origin.val : null,
  });
  if (started.ok) return NextResponse.json({ chatId, turn: started.val, text: INTERVIEW_OPENER });
  if (started.err.type === 'ALREADY_RUNNING') {
    return NextResponse.json({ error: 'A reply is already in progress.' }, { status: 409 });
  }
  if (started.err.type === 'NO_MODEL') {
    return NextResponse.json(
      { error: 'No model is configured for this organization.' },
      { status: 409 }
    );
  }
  logger.warn(
    '{actor} opened the questions about themselves, but the conversation did not start ({kind}); the sheet said so: {error}',
    {
      component: COMPONENT,
      ...who(session),
      chatId,
      kind: started.err.type,
      error: started.err.message ?? '',
    }
  );
  return NextResponse.json(
    { error: started.err.message ?? 'The questions could not be started.' },
    { status: 409 }
  );
}
