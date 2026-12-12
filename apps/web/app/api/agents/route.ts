/**
 * Your agents: list and create.
 *
 * The save itself — normalize against org caps, validate against THIS
 * caller's tool projection, persist, audit, describe — is the shared
 * saveAgent path (lib/agents/save.ts), which the MCP agents tools run
 * through too. This route is the HTTP translation around it.
 *
 * A create returns any freshly minted API-trigger keys exactly once; only
 * their SHA-256 digests are stored.
 *
 * An admin may make a bot the organization's instead of their own
 * (lib/agents/organization-bots.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { parseAgentPayload } from '@/lib/agents/payload';
import { listAgents } from '@/lib/agents/store';
import { saveAgent } from '@/lib/agents/save';
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { isRecord } from '@renkei/guards';
import { isOrganizationAdmin } from '@/lib/agents/organization-bots';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const agents = await listAgents(session.subject);
  return NextResponse.json({ agents });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = parseAgentPayload(body);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  // The summary is written AFTER the response: authoring must never wait
  // on a model. The builder polls the agent until description_status
  // resolves and shows a writing indicator meanwhile.
  // `organization: true` makes it the organization's own rather than the
  // caller's: an admin's to make, and any admin's from then on.
  const organization = isRecord(body) && body.organization === true;
  if (organization && !(await isOrganizationAdmin(session.subject))) {
    return NextResponse.json(
      { error: 'Only an admin can make a bot the organization owns.' },
      { status: 403 }
    );
  }
  const result = await saveAgent(session.subject, parsed, {
    defer: after,
    ...(organization ? { ownerSubject: ORGANIZATION_BOT_SUBJECT } : {}),
  });
  if (result.outcome === 'not-found') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  // 'valid-dry-run' cannot happen (no dryRun passed); narrowing to 'saved'.
  if (result.outcome !== 'saved') {
    return NextResponse.json(
      { issues: result.outcome === 'invalid' ? result.issues : [] },
      { status: 422 }
    );
  }

  return NextResponse.json(
    { agentId: result.agentId, apiKeys: result.apiKeys, descriptionPending: true },
    { status: 201 }
  );
}
