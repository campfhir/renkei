/**
 * One space: read (any member), settings (editor+; publishing is the
 * owner's), delete (owner). A chat space and a code space alike: the
 * model their new chats start on is set here for both.
 */

import type { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { NextResponse } from 'next/server';
import {
  chatRequestContext,
  jsonError,
  optionalString,
  readJsonBody,
} from '@/lib/chat/route-support';
import { resolveSpaceAccess } from '@/lib/chat/access';
import {
  deleteSpace,
  updateSpace,
  SPACE_INSTRUCTIONS_MAX_CHARS,
  SPACE_NAME_MAX_CHARS,
  type SpacePatch,
} from '@/lib/chat/spaces';
import { parseToolConfig } from '@/lib/chat/tool-config';
import { loadSpaceView } from '@/lib/chat/space-view';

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
  const view = await loadSpaceView(session.subject, spaceId, access);
  if (!view) return jsonError(404, 'not-found', 'No such space');
  return NextResponse.json(view);
}

export async function PATCH(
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
    return jsonError(403, 'read-only', 'Only editors can change this space.');
  const body = await readJsonBody(request);
  const patch: SpacePatch = {};
  const name = optionalString(body.name, SPACE_NAME_MAX_CHARS);
  if (name !== undefined) {
    if (!name) return jsonError(400, 'invalid', 'The name cannot be empty');
    patch.name = name;
  }
  const description = optionalString(body.description, 2_000);
  if (description !== undefined) patch.description = description || null;
  const instructions = optionalString(body.instructions, SPACE_INSTRUCTIONS_MAX_CHARS);
  if (instructions !== undefined) patch.instructions = instructions || null;
  if (body.toolConfig === null) patch.toolConfig = null;
  else if (body.toolConfig !== undefined) {
    const parsed = parseToolConfig(body.toolConfig);
    if (!parsed) return jsonError(400, 'invalid', 'Invalid tool configuration');
    patch.toolConfig = parsed;
  }
  if (body.llmModelId === null) patch.llmModelId = null;
  else if (body.llmModelId !== undefined) {
    const model =
      typeof body.llmModelId === 'string' && isUuid(body.llmModelId)
        ? await getDataStore().llmModels.findEnabledChatModel(body.llmModelId)
        : null;
    if (!model) return jsonError(400, 'invalid', 'That model is not on offer');
    patch.llmModelId = model.id;
  }
  const updated = await updateSpace(spaceId, patch, access.cipher);
  if (!updated) return jsonError(404, 'not-found', 'No such space');
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const deleted = await deleteSpace(session.subject, spaceId);
  if (!deleted) return jsonError(404, 'not-found', 'No such space');
  return NextResponse.json({ ok: true });
}
