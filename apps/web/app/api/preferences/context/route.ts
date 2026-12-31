/**
 * What the person has told Renkei about themselves
 * (@renkei/agents/person-context), for Preferences › Profile, About you: the
 * markdown as they keep it, read and replaced whole. Only ever the
 * caller's own: there is no subject in the address or the body.
 */

import { NextRequest, NextResponse } from 'next/server';
import { PERSON_CONTEXT_MAX_CHARS, readPersonContext } from '@renkei/agents/person-context';
import { isRecord } from '@renkei/guards';
import { saveMyContext } from '@/lib/context/person';
import { getSessionFromRequest } from '@/lib/session';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const about = await readPersonContext(session.subject);
  if (about.unavailable) {
    return NextResponse.json({ error: 'It could not be opened right now.' }, { status: 409 });
  }
  return NextResponse.json({ markdown: about.markdown });
}

/** Replace the document with `markdown`; empty clears it. */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const markdown = isRecord(body) ? body.markdown : null;
  if (typeof markdown !== 'string') {
    return NextResponse.json({ error: 'Expected the markdown to save.' }, { status: 400 });
  }
  if (markdown.length > PERSON_CONTEXT_MAX_CHARS) {
    return NextResponse.json(
      { error: `Keep it under ${PERSON_CONTEXT_MAX_CHARS} characters.` },
      { status: 400 }
    );
  }
  try {
    const saved = await saveMyContext(session.subject, markdown);
    if (saved) return NextResponse.json({ markdown: saved.markdown });
    logger.warn(
      '{actor} changed what they told Renkei about themselves, but their key is unavailable so it could not be encrypted; nothing was saved',
      { component: 'api/preferences/context', ...who(session) }
    );
    return NextResponse.json({ error: 'It could not be encrypted.' }, { status: 409 });
  } catch (error) {
    logger.error(
      '{actor} changed what they told Renkei about themselves, but it was not saved: {error}',
      {
        component: 'api/preferences/context',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  }
}
