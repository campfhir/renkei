/**
 * A bot's photo. GET serves it to anyone signed in: a bot's face is shown
 * wherever the bot is named, like its name. PUT takes the picture's bytes
 * as the request body and keeps them in place of any it had; DELETE takes
 * the photo away and the bot goes back to its letters. Both are for
 * whoever may change the bot: its owner, or a person it is shared with to
 * manage.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { photoFromRequest, photoResponse } from '@/lib/photos/store';
import { getSessionFromRequest } from '@/lib/session';

type Params = { params: Promise<{ agentId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return new NextResponse(null, { status: 401 });
  if (!isUuid(agentId)) return new NextResponse(null, { status: 404 });
  return photoResponse({ kind: 'agent', id: agentId });
}

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const photo = await photoFromRequest(request);
  if ('error' in photo) {
    return NextResponse.json({ error: photo.error }, { status: photo.status });
  }
  try {
    const kept = await getDataStore().photos.set({ kind: 'agent', id: agentId }, photo);
    if (!kept) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (error) {
    logger.error(
      '{actor} chose a photo for a bot, but it could not be stored; the bot keeps the face it had: {error}',
      {
        component: 'api/agents/photo',
        ...who(session),
        agentId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'The photo could not be saved.' }, { status: 500 });
  }
  return NextResponse.json({ saved: true });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await getDataStore().photos.remove({ kind: 'agent', id: agentId });
  } catch (error) {
    logger.error(
      '{actor} took a bot’s photo away, but it could not be removed; the bot keeps it: {error}',
      {
        component: 'api/agents/photo',
        ...who(session),
        agentId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'The photo could not be removed.' }, { status: 500 });
  }
  return NextResponse.json({ removed: true });
}
