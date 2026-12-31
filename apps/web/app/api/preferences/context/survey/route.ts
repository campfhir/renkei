/**
 * The offer of the questions about you (lib/context/person.ts): whether it
 * stands for the caller, which a chat's page reads to show it above the
 * message box, and "Not now", which ends it until a later count of
 * their prompts offers them again. Only ever the
 * caller's own.
 */

import { NextRequest, NextResponse } from 'next/server';
import { aboutSurveyOffered, dismissAboutSurvey } from '@/lib/context/person';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({ offered: await aboutSurveyOffered(session.subject) });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  try {
    await dismissAboutSurvey(session.subject);
    logger.info('{actor} said not now to the questions about themselves', {
      component: 'api/preferences/context/survey',
      ...who(session),
    });
    return NextResponse.json({ offered: false });
  } catch (error) {
    logger.error(
      '{actor} turned down the questions about themselves, but that was not kept; they are offered again: {error}',
      {
        component: 'api/preferences/context/survey',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  }
}
