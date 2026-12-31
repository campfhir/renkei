/**
 * A person's own notes on what their chats carry of their teams
 * (@renkei/agents/team-context), for Preferences › Profile, Your teams:
 * replaced whole. Only ever the caller's own: there is no subject in the
 * address or the body.
 */

import { NextRequest, NextResponse } from 'next/server';
import { TEAM_NOTES_MAX_CHARS, writeTeamNotes } from '@renkei/agents/team-context';
import { isRecord } from '@renkei/guards';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/** Replace the notes with `markdown`; empty clears them. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const markdown = isRecord(body) ? body.markdown : null;
  if (typeof markdown !== 'string') {
    return NextResponse.json({ error: 'Expected the notes to save.' }, { status: 400 });
  }
  if (markdown.length > TEAM_NOTES_MAX_CHARS) {
    return NextResponse.json(
      { error: `Keep it under ${TEAM_NOTES_MAX_CHARS} characters.` },
      { status: 400 }
    );
  }
  try {
    const saved = await writeTeamNotes(session.subject, markdown);
    if (saved !== null) return NextResponse.json({ markdown: saved });
    logger.warn(
      '{actor} changed their notes on their teams, but they could not be encrypted; nothing was saved',
      { component: 'api/preferences/team-notes', ...who(session) }
    );
    return NextResponse.json({ error: 'It could not be encrypted.' }, { status: 409 });
  } catch (error) {
    logger.error('{actor} changed their notes on their teams, but they were not saved: {error}', {
      component: 'api/preferences/team-notes',
      ...who(session),
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  }
}
