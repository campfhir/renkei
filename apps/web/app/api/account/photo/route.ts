/**
 * The signed-in person's own photo. PUT takes the picture's bytes as the
 * request body and keeps them in place of any they had; DELETE takes the
 * photo away and their letters are shown again. Nobody sets another
 * person's: the subject is the session's, never the request's. It is
 * served to colleagues from /api/people/[subject]/photo.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import { photoFromRequest } from '@/lib/photos/store';
import { getSessionFromRequest } from '@/lib/session';

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const photo = await photoFromRequest(request);
  if ('error' in photo) {
    return NextResponse.json({ error: photo.error }, { status: photo.status });
  }
  try {
    await getDataStore().photos.set({ kind: 'person', id: session.subject }, photo);
  } catch (error) {
    logger.error(
      '{actor} chose a photo for themselves, but it could not be stored; they keep the one they had: {error}',
      {
        component: 'api/account/photo',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'The photo could not be saved.' }, { status: 500 });
  }
  return NextResponse.json({ saved: true });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  try {
    await getDataStore().photos.remove({ kind: 'person', id: session.subject });
  } catch (error) {
    logger.error(
      '{actor} took their own photo away, but it could not be removed; they keep it: {error}',
      {
        component: 'api/account/photo',
        ...who(session),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'The photo could not be removed.' }, { status: 500 });
  }
  return NextResponse.json({ removed: true });
}
