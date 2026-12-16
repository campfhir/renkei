/**
 * security: creating inside a space requires access to that space, in any
 * role, since members chat with the space's context. The chat itself is
 * always the creator's.
 *
 * invariant: in a code space any number of chats may be open at once: each
 * works in a worktree of its own (lib/code/turn.ts). A temporary chat
 * (lib/chat/temporary.ts) stands outside spaces. In a chat about a project
 * (lib/projects/ask.ts), temporary is a quick question nobody else reads.
 */

import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { preferredChatModelId } from '@/lib/chat/preferred-model';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { loadChatSidebar } from '@/lib/chat/sidebar';
import { createChat } from '@/lib/chat/store';
import { getSpaceRow } from '@/lib/chat/spaces';
import { resolveResourceAccess } from '@/lib/chat/access';
import { projectAccess } from '@/lib/projects/projects';
import { parseToolConfig } from '@/lib/chat/tool-config';
import { TEMPORARY_OUTSIDE_SPACES } from '@/lib/chat/temporary';
import { startCheckoutPreparation } from '@/lib/code/checkout';
import { getOrigin } from '@/lib/get-origin';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  return NextResponse.json(await loadChatSidebar(session.subject));
}

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);

  let spaceId: string | null = null;
  if (typeof body.spaceId === 'string' && body.spaceId) {
    if (!isUuid(body.spaceId)) return jsonError(404, 'not-found', 'No such space');
    const access = await resolveResourceAccess(session.subject, 'space', body.spaceId);
    if (!access) return jsonError(404, 'not-found', 'No such space');
    spaceId = body.spaceId;
  }
  // security: anyone on the project starts a chat about it (its Ask tab).
  let projectId: string | null = null;
  if (typeof body.projectId === 'string' && body.projectId && !spaceId) {
    if (!(await projectAccess(session.subject, body.projectId)))
      return jsonError(404, 'not-found', 'No such project');
    projectId = body.projectId;
  }
  const temporary = body.temporary === true;
  if (temporary && spaceId) {
    return jsonError(400, 'temporary-space', TEMPORARY_OUTSIDE_SPACES);
  }
  // invariant: with no model asked for, the space's own, else the person's
  // preferred one.
  const llmModelId =
    typeof body.llmModelId === 'string' && isUuid(body.llmModelId)
      ? body.llmModelId
      : await preferredChatModelId(session.subject, spaceId);
  const toolConfig = body.toolConfig === undefined ? null : parseToolConfig(body.toolConfig);
  const input = {
    ownerSubject: session.subject,
    llmModelId,
    toolConfig,
    thinkingEnabled: body.thinkingEnabled === true,
  };
  const space = spaceId ? await getSpaceRow(spaceId) : null;
  const chatId = await createChat({
    ...input,
    spaceId,
    projectId,
    autoMode: space?.kind === 'code',
    temporary,
  });
  // why: a code chat's checkout (lib/code/checkout.ts) is prepared now,
  // behind the answer, so its first message finds the tools ready rather than
  // waiting on the clone. A local code space has no checkout here to prepare.
  if (space?.kind === 'code' && !space.local) {
    const origin = await getOrigin(request);
    after(() =>
      startCheckoutPreparation({
        chatId,
        subject: session.subject,
        ...(origin.ok ? { origin: origin.val } : {}),
      })
    );
  }
  return NextResponse.json({ chatId, llmModelId }, { status: 201 });
}
