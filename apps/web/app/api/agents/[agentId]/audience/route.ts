/**
 * Who one of the organization's bots is open to: the people named and the
 * roles named (lib/agents/organization-bots.ts). An admin reads and
 * writes it; for anybody else, and for a person's own bot, which is
 * shared person by person instead (../access), there is nothing here.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ORGANIZATION_BOT_SUBJECT, isOrganizationBot } from '@renkei/agents';
import { getDataStore } from '@renkei/db';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { audienceOf, parseAudience } from '@/lib/agents/organization-bots';
import { recordAuditEvent } from '@/lib/audit-events';
import { listIdentities } from '@/lib/identity';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { getSessionFromRequest } from '@/lib/session';

const NOT_FOUND = { error: 'Not found' };

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access?.viewerIsOwner || !isOrganizationBot(access.ownerSubject)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }
  const [audience, people, roles] = await Promise.all([
    audienceOf(agentId),
    listIdentities(),
    getDataStore().roles.list(),
  ]);
  return NextResponse.json({
    audience: audience ?? { subjects: [], roleIds: [] },
    people,
    roles: roles.map(({ id, name }) => ({ id, name })),
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const audience = parseAudience(await request.json().catch(() => null));
  if ('error' in audience) return NextResponse.json({ error: audience.error }, { status: 400 });
  const known = new Set((await getDataStore().roles.list()).map((role) => role.id));
  if (!audience.roleIds.every((id) => known.has(id))) {
    return NextResponse.json({ error: 'No such role.' }, { status: 400 });
  }

  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access?.viewerIsOwner || !isOrganizationBot(access.ownerSubject)) {
    return NextResponse.json(NOT_FOUND, { status: 404 });
  }
  const saved = await getDataStore().agents.setAudience(
    ORGANIZATION_BOT_SUBJECT,
    agentId,
    audience
  );
  if (!saved) return NextResponse.json(NOT_FOUND, { status: 404 });

  logger.info(
    '{actor} opened the organization’s bot "{agent}" to {people} people and {roles} roles',
    {
      component: 'agents/audience',
      ...who(session),
      agentId,
      agent: access.agent.name,
      people: audience.subjects.length,
      roles: audience.roleIds.length,
    }
  );
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'agent.audience_changed',
    targetKind: 'agent',
    targetLabel: access.agent.name,
    details: { subjects: audience.subjects, roleIds: audience.roleIds },
  });
  return NextResponse.json({ audience });
}
