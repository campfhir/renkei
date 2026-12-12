/**
 * Making a local code space: a code space whose files are on the
 * person's own machine (migration 219). The Renkei CLI makes one for the
 * folder it is started in; the row names no repository, nothing is cloned,
 * and no sandbox is asked for — so, unlike lib/code/create-space.ts,
 * neither a git host connection nor code workspaces on the deployment are
 * needed. The space keeps a chat space's instructions, memory,
 * toolset, sharing and chats.
 */

import type { ActorFields } from '@renkei/db';
import { optionalString } from '@/lib/chat/route-support';
import { createSpace, SPACE_INSTRUCTIONS_MAX_CHARS, SPACE_NAME_MAX_CHARS } from '@/lib/chat/spaces';
import { defaultToolConfig } from '@/lib/chat/tool-config';
import { getDefaultChatTools } from '@/lib/chat/tool-prefs';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';

export type CreateLocalCodeSpaceOutcome =
  | { ok: true; spaceId: string; name: string }
  | { ok: false; status: number; code: string; message: string };

/**
 * `body` is the request as the CLI sends it: `name` (the folder's name,
 * unless the person chose another), and optionally `description` and
 * `instructions`. `actor` is who a log line names (docs/logging.md).
 */
export async function createLocalCodeSpace(
  subject: string,
  actor: ActorFields,
  body: Record<string, unknown>
): Promise<CreateLocalCodeSpaceOutcome> {
  const refuse = (status: number, code: string, message: string) =>
    ({ ok: false, status, code, message }) as const;
  const name = optionalString(body.name, SPACE_NAME_MAX_CHARS);
  if (!name) return refuse(400, 'invalid', 'A space needs a name.');
  const description = optionalString(body.description, 2_000) ?? null;
  const instructions = optionalString(body.instructions, SPACE_INSTRUCTIONS_MAX_CHARS) ?? null;
  // The person's own default for code spaces, else the code default,
  // copied onto the space now as for any code space. Nothing is locked
  // on: a local space needs no git host and has no sandbox.
  const toolConfig =
    (await getDefaultChatTools(subject, { fresh: true, kind: 'code' })) ??
    defaultToolConfig('code');

  const spaceId = await createSpace({
    ownerSubject: subject,
    name,
    description: description || null,
    instructions: instructions || null,
    toolConfig,
    local: true,
  });
  if (!spaceId) {
    logger.error(
      '{actor} created the local code space "{name}", but the content encryption key is not configured; the space was not saved',
      { component: 'code/local/create-space', ...actor, name }
    );
    return refuse(500, 'content-key', 'The content encryption key is not configured.');
  }
  recordAuditEvent({
    actorSubject: subject,
    action: 'code.project.created',
    targetKind: 'code_project',
    targetLabel: name,
    details: { spaceId, local: true },
  });
  return { ok: true, spaceId, name };
}
