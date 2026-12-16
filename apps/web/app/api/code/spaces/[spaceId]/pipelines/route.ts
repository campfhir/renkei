/**
 * security: `?view=summary` carries counts and the last run, no variable
 * names or values. Values go to Bitbucket once and are never echoed.
 *
 * why: these routes are a person's gesture on the page, not chat tools. A
 * chat has its own, narrower path to the variables
 * (lib/code/pipeline-tools.ts): it can commit the YAML, and read and set the
 * plain variables, but never sees or changes a secured one and cannot flip
 * the switch.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { bitbucketAuthFor } from '@/lib/code/bitbucket-browse';
import { missingScope, pipelinesSpaceContext } from '@/lib/code/pipelines-access';
import {
  PIPELINES_CONFIG_SCOPE,
  PIPELINES_VARIABLE_SCOPE,
  readPipelineSetup,
  setPipelinesEnabled,
  summarize,
} from '@/lib/code/bitbucket-pipelines';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await pipelinesSpaceContext(request, spaceId);
  if (!found.ok) return found.response;
  const { space, subject, scopes, branchAsked } = found.context;
  const configureNeeds = missingScope(scopes, PIPELINES_CONFIG_SCOPE);
  const variablesNeeds = missingScope(scopes, PIPELINES_VARIABLE_SCOPE);
  const auth = await bitbucketAuthFor(request, subject);
  const read = await readPipelineSetup(auth, space.repo.fullName, space.repo.branch, {
    readSwitch: configureNeeds === null,
    ...(branchAsked ? { runsBranch: branchAsked } : {}),
  });
  if (!read.ok) {
    logger.warn(
      '{actor} opened the Pipelines page of the code space "{space}" ({repository}), but Bitbucket did not answer; the page showed the error: {error}',
      {
        component: 'api/code/spaces/pipelines',
        ...(await whoIs(subject)),
        spaceId,
        space: space.name,
        repository: space.repo.fullName,
        error: read.error,
      }
    );
    return jsonError(502, 'bitbucket', read.error);
  }
  const setup = configureNeeds ? { ...read.setup, enabledError: configureNeeds } : read.setup;
  const access = { configureNeeds, variablesNeeds };
  if (request.nextUrl.searchParams.get('view') === 'summary') {
    return NextResponse.json({ ...summarize(setup), access });
  }
  return NextResponse.json({ ...setup, access });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await pipelinesSpaceContext(request, spaceId, { write: true });
  if (!found.ok) return found.response;
  const { space, subject, scopes } = found.context;
  const needs = missingScope(scopes, PIPELINES_CONFIG_SCOPE);
  if (needs) return jsonError(403, 'scope', needs);
  const body = await readJsonBody(request);
  if (typeof body.enabled !== 'boolean') return jsonError(400, 'invalid', 'On or off?');
  const auth = await bitbucketAuthFor(request, subject);
  const set = await setPipelinesEnabled(auth, space.repo.fullName, body.enabled);
  if (!set.ok) {
    logger.warn(
      '{actor} switched pipelines {onOff} for the code space "{space}" ({repository}), but Bitbucket refused; the switch is unchanged: {error}',
      {
        component: 'api/code/spaces/pipelines',
        ...(await whoIs(subject)),
        spaceId,
        space: space.name,
        repository: space.repo.fullName,
        onOff: body.enabled ? 'on' : 'off',
        error: set.error,
      }
    );
    return jsonError(502, 'bitbucket', set.error);
  }
  recordAuditEvent({
    actorSubject: subject,
    action: set.enabled ? 'code.pipelines.enabled' : 'code.pipelines.disabled',
    targetKind: 'code_space',
    targetLabel: space.name,
    details: { spaceId, repository: space.repo.fullName },
  });
  return NextResponse.json({ enabled: set.enabled });
}
