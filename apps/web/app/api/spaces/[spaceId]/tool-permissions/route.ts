/**
 * A chat space's (or code space's) own tool settings for its chats
 * (lib/chat/space-permissions.ts): Allow — an act tool runs without
 * asking in the space's chats — and Ask — a tool that only reads, made
 * to ask first. Anyone the space is shared with reads them (its chats
 * follow them); its editors change them. Allowing a tool the organization
 * locks is refused: it asks whatever is allowed. A chat can still block a
 * tool or make it ask for itself (tool-decision.ts).
 *
 * PUT `{ tool, rule: 'allow' | 'ask' | 'clear' }`.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getOrgSettings } from '@renkei/settings';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import {
  NO_SPACE_TOOL_SETTINGS,
  isSpaceToolRule,
  rememberSpaceToolRule,
} from '@/lib/chat/space-permissions';
import { TOOL_NAME } from '@/lib/chat/permission-rules';
import { listChatToolGroups } from '@/lib/chat/permission-catalog';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

async function answer(
  session: { subject: string; roles: string[] },
  spaceId: string,
  canEdit: boolean
) {
  const [space, org, tools] = await Promise.all([
    getSpaceRow(spaceId),
    getOrgSettings(),
    listChatToolGroups(session.subject, session.roles).catch(() => []),
  ]);
  return {
    settings: space?.toolSettings ?? NO_SPACE_TOOL_SETTINGS,
    locked: org.ok ? org.val.lockedHighRiskTools : [],
    tools,
    canEdit,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const access = await resolveSpaceAccess(ready.context.session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  return NextResponse.json(await answer(ready.context.session, spaceId, access.role !== 'viewer'));
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  if (access.role === 'viewer') {
    return jsonError(403, 'read-only', 'Only editors can change this space.');
  }
  const body = await readJsonBody(request);
  if (typeof body.tool !== 'string' || !TOOL_NAME.test(body.tool) || !isSpaceToolRule(body.rule)) {
    return jsonError(400, 'invalid-setting', "Expected tool and rule 'allow', 'ask' or 'clear'");
  }
  const tool = body.tool;
  const rule = body.rule;
  if (rule === 'allow') {
    const org = await getOrgSettings();
    if (!org.ok || org.val.lockedHighRiskTools.includes(tool)) {
      return jsonError(
        409,
        'locked',
        'Your organization locks this tool as high risk, so it asks every time'
      );
    }
  }
  const space = await getSpaceRow(spaceId);
  const stored = await rememberSpaceToolRule(spaceId, tool, rule);
  if (!stored) return jsonError(404, 'not-found', 'No such space');
  logger.info('{actor} set {tool} to {rule} for the chats of space "{space}"', {
    component: 'api/spaces/tool-permissions',
    ...who(session),
    tool,
    rule,
    space: space?.name ?? 'Untitled space',
    spaceId,
  });
  return NextResponse.json(await answer(session, spaceId, true));
}
