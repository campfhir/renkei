/**
 * A code space's environments: GET answers the Environments page
 * (lib/ci/environments.ts — each environment, the branches assigned to
 * it, what the builder keeps for each branch, what its pipelines last
 * reported, and the repository's branches as its host lists them, read
 * with the person's own grant); PUT replaces the list (editors), under
 * the rules of lib/ci/environment-rules.ts: one production environment
 * holding at most one branch, a branch in one environment, and only
 * branches the remote has.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { readEnvironmentList } from '@/lib/ci/environment-rules';
import { environmentChanges, environmentsPage, saveEnvironments } from '@/lib/ci/environments';
import { builderContext } from '@/lib/ci/pipeline-builder-access';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await builderContext(request, spaceId);
  if (!found.ok) return found.response;
  const { space, subject, origin, host, canEdit } = found.context;
  return NextResponse.json(await environmentsPage(host, { subject, origin }, space, canEdit));
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await builderContext(request, spaceId, { write: true });
  if (!found.ok) return found.response;
  const { space, subject, origin, host, canEdit } = found.context;
  const body = await readJsonBody(request);
  const list = readEnvironmentList(body.environments);
  if (!list) {
    return NextResponse.json(
      { error: 'The environments were not sent as a list.', problems: [] },
      { status: 400 }
    );
  }
  const caller = { subject, origin };
  const saved = await saveEnvironments(host, caller, space, list);
  if (!saved.ok) {
    logger.warn(
      '{actor} changed the environments of the space "{space}" ({repository}), but the list breaks a rule; nothing was saved: {problems}',
      {
        component: 'api/code/spaces/environments',
        ...(await whoIs(subject)),
        spaceId,
        space: space.name,
        repository: space.repo.fullName,
        problems: saved.problems.join(' '),
      }
    );
    return NextResponse.json(
      { error: saved.problems[0] ?? 'The environments cannot be saved.', problems: saved.problems },
      { status: 400 }
    );
  }
  const changes = environmentChanges(saved.before, saved.environments);
  if (changes.length > 0) {
    recordAuditEvent({
      actorSubject: subject,
      action: 'ci.environments_saved',
      targetKind: 'code_project',
      targetLabel: space.name,
      details: { spaceId, repository: space.repo.fullName, changes },
    });
  }
  return NextResponse.json(await environmentsPage(host, caller, space, canEdit));
}
