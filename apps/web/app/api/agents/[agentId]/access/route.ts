/**
 * Who a bot is shared with — the "Shared with" tab's data. Owner only,
 * structurally: every helper is keyed by the caller's own subject, so
 * someone else's bot is a 404.
 *
 * GET returns the shares plus the organization's people (recorded
 * identities) for the picker. POST shares the bot with one person, or
 * changes how it is shared with them: `access` says whether they can ask
 * it or manage it, and `changes` what their asking may lead to (nothing,
 * a change that waits for the owner, or whatever the bot is allowed).
 * Left out, they are the careful ones: can ask, and ask me first.
 * Removing a share is the [grantId] route's DELETE.
 */

import { DEACTIVATED_REFUSAL, isDeactivated } from '@/lib/people/deactivation';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { getIdentityDisplay, listIdentities } from '@/lib/identity';
import { getAgent } from '@/lib/agents/store';
import { grantAgentAccess, listAgentAccessGrants } from '@/lib/agents/access-grants';
import { isRecord } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { notifyAgentShared } from '@/lib/agents/share-notification';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const grants = await listAgentAccessGrants(session.subject, agentId);
  if (grants === null) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const people = (await listIdentities()).filter((person) => person.subject !== session.subject);
  return NextResponse.json({ grants, people });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const sent = isRecord(body) ? body : {};
  const granteeSubject = sent.granteeSubject;
  const expiresAtRaw = sent.expiresAt ?? null;
  if (typeof granteeSubject !== 'string' || granteeSubject.length === 0) {
    return NextResponse.json({ error: 'granteeSubject is required' }, { status: 400 });
  }
  const access = sent.access ?? 'ask';
  if (access !== 'ask' && access !== 'manage') {
    return NextResponse.json({ error: 'access is "ask" or "manage"' }, { status: 400 });
  }
  const changes = sent.changes ?? 'ask';
  if (changes !== 'deny' && changes !== 'ask' && changes !== 'allow') {
    return NextResponse.json({ error: 'changes is "deny", "ask" or "allow"' }, { status: 400 });
  }

  let expiresAt: Date | null = null;
  if (typeof expiresAtRaw === 'string' && expiresAtRaw.length > 0) {
    const parsed = new Date(expiresAtRaw);
    if (Number.isNaN(parsed.getTime())) {
      return NextResponse.json({ error: 'expiresAt is not a date' }, { status: 400 });
    }
    if (parsed.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'expiresAt is already in the past' }, { status: 400 });
    }
    expiresAt = parsed;
  } else if (expiresAtRaw !== null && expiresAtRaw !== undefined) {
    return NextResponse.json({ error: 'expiresAt is not a date' }, { status: 400 });
  }

  // A grant is addressed to a recorded person, not a free-typed string — a
  // typo'd subject would sit granting nothing to nobody, invisibly.
  const grantee = await getIdentityDisplay(granteeSubject);
  if (!grantee) return NextResponse.json({ error: 'No such person in this org' }, { status: 400 });
  if (await isDeactivated(granteeSubject)) {
    return NextResponse.json({ error: DEACTIVATED_REFUSAL }, { status: 400 });
  }

  const agent = await getAgent(session.subject, agentId);
  if (!agent) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Changing how it is shared with someone who already has it is not news to them.
  const already = (await listAgentAccessGrants(session.subject, agentId))?.some(
    (grant) => grant.granteeSubject === granteeSubject && !grant.expired
  );
  const outcome = await grantAgentAccess(session.subject, agentId, {
    granteeSubject,
    expiresAt,
    access,
    changes,
  });
  if (outcome === 'NOT_FOUND') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (outcome === 'SELF') {
    return NextResponse.json({ error: 'You already have access to your own bot' }, { status: 400 });
  }

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'agent.access_granted',
    targetKind: 'agent',
    targetLabel: agent.name,
    details: {
      granteeSubject,
      access,
      changes,
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
    },
  });
  if (!already) {
    notifyAgentShared({
      granteeSubject,
      actorSubject: session.subject,
      agentId,
      agentName: agent.name,
    });
  }
  const grants = await listAgentAccessGrants(session.subject, agentId);
  return NextResponse.json({ grants: grants ?? [] });
}
