/**
 * A space's owner asks an administrator to allow someone to edit the
 * space, when their permissions only reach reading it, or to have it at
 * all (lib/access-requests.ts, lib/chat/space-ceiling.ts).
 *
 *   POST { subject, role: 'viewer' | 'editor', note? } → { ok: true }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isRecord, isString } from '@renkei/guards';
import { askForAccess } from '@/lib/access-requests';
import { isGrantRole, resolveResourceAccess } from '@/lib/chat/access';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { missingForSpace } from '@/lib/chat/space-ceiling';
import { heldBy } from '@/lib/held';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  if (!access || access.role !== 'owner') return jsonError(404, 'not-found', 'Not found');
  const body = await readJsonBody(request);
  if (!isRecord(body) || !isString(body.subject) || !isGrantRole(body.role)) {
    return jsonError(400, 'invalid', 'Say who, and whether they read or edit.');
  }
  const space = await getDataStore().spaces.get(spaceId);
  if (!space) return jsonError(404, 'not-found', 'Not found');
  const note = isString(body.note) && body.note.trim() ? body.note.trim().slice(0, 300) : null;
  const asked = await askForAccess({
    by: session.subject,
    kind: 'space',
    resource: { id: spaceId, name: space.name },
    subject: body.subject,
    permissions: missingForSpace(body.role, await heldBy(body.subject)),
    note: note ?? (body.role === 'editor' ? 'To edit' : 'To read'),
    at: new Date(),
  });
  if (!asked.ok) return jsonError(asked.status, 'refused', asked.error);
  const owner = await whoIs(body.subject);
  logger.info('{actor} asked an administrator to allow {owner} more in the space "{space}"', {
    component: 'api/spaces',
    ...who(session),
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
    space: space.name,
    spaceId,
    permissions: asked.request.permissions,
    requestId: asked.request.id,
  });
  return NextResponse.json({ ok: true }, { status: 201 });
}
