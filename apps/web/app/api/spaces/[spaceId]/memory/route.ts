/**
 * A space's memory: read by any member, written and pruned by editors.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getOrgSettings } from '@renkei/settings';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { appendSpaceMemory, forgetSpaceMemory, readSpaceMemory } from '@/lib/chat/memory';
import { createOutboundRedactor } from '@/lib/chat/outbound-redaction';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  const memory = await readSpaceMemory(spaceId, access.cipher, {
    maxEntries: 300,
  });
  return NextResponse.json({
    summary: memory.summary,
    entries: memory.entries.map((entry) => ({
      id: entry.id,
      content: entry.content,
      authorSubject: entry.authorSubject,
      chatId: entry.chatId,
      createdAt: entry.createdAt.toISOString(),
    })),
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  if (access.role === 'viewer') return jsonError(403, 'read-only', 'Only editors can add notes.');
  const body = await readJsonBody(request);
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) return jsonError(400, 'invalid', 'Write something first');
  const settings = await getOrgSettings();
  const redactor = settings.ok ? createOutboundRedactor(settings.val) : null;
  const id = await appendSpaceMemory({
    spaceId,
    content: redactor ? redactor.apply(content).text : content,
    authorSubject: session.subject,
    chatId: null,
    cipher: access.cipher,
  });
  if (!id) {
    const space = await getSpaceRow(spaceId).catch(() => null);
    logger.error(
      '{actor} added a memory note of {chars} characters to the space "{space}", but it was not saved: the content encryption key is not available',
      {
        component: 'api/spaces/memory',
        ...who(session),
        spaceId,
        space: space?.name ?? '(unknown space)',
        chars: content.length,
      }
    );
    return jsonError(500, 'content-key', 'The note could not be saved.');
  }
  return NextResponse.json({ id }, { status: 201 });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  if (access.role === 'viewer')
    return jsonError(403, 'read-only', 'Only editors can remove notes.');
  const body = await readJsonBody(request);
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string')
    : [];
  const deleted = await forgetSpaceMemory(
    spaceId,
    body.all === true ? { kind: 'all' } : { kind: 'entries', ids }
  );
  return NextResponse.json({ deleted });
}
