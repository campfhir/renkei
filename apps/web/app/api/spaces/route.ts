/**
 * Spaces: the ones this person can open, and creation.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  chatRequestContext,
  jsonError,
  optionalString,
  readJsonBody,
} from '@/lib/chat/route-support';
import { createSpace, SPACE_INSTRUCTIONS_MAX_CHARS, SPACE_NAME_MAX_CHARS } from '@/lib/chat/spaces';
import { parseToolConfig } from '@/lib/chat/tool-config';
import { loadChatSidebar } from '@/lib/chat/sidebar';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const sidebar = await loadChatSidebar(session.subject);
  return NextResponse.json({ spaces: sidebar.spaces });
}

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const name = optionalString(body.name, SPACE_NAME_MAX_CHARS);
  if (!name) return jsonError(400, 'invalid', 'Give the space a name');
  const description = optionalString(body.description, 2_000) ?? null;
  const instructions = optionalString(body.instructions, SPACE_INSTRUCTIONS_MAX_CHARS) ?? null;
  const toolConfig = body.toolConfig === undefined ? null : parseToolConfig(body.toolConfig);
  const spaceId = await createSpace({
    ownerSubject: session.subject,
    name,
    description: description || null,
    instructions: instructions || null,
    toolConfig,
  });
  if (!spaceId) {
    logger.error(
      '{actor} created the space "{name}", but the content encryption key is not configured; the space was not saved',
      {
        component: 'api/spaces',
        ...who(session),
        name,
      }
    );
    return jsonError(500, 'content-key', 'The content encryption key is not configured.');
  }
  return NextResponse.json({ spaceId }, { status: 201 });
}
