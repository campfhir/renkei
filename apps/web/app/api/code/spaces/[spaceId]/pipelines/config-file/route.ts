/**
 * A code space's `bitbucket-pipelines.yml` on its branch: GET reads
 * it as text (any member; null when there is none), PUT commits new
 * text to the branch with the person's own grant (editors) — how a
 * pipeline file is started from a template, or edited, without a chat.
 * Stands on the scope a code space's pushes stand on, and Bitbucket's
 * own refusal (a restricted branch, say) is reported in its words.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { bitbucketAuthFor } from '@/lib/code/bitbucket-browse';
import {
  PIPELINES_FILE_SCOPE,
  commitPipelineConfigFile,
  readPipelineConfigFile,
} from '@/lib/code/bitbucket-pipelines';
import { recordAuditEvent } from '@/lib/audit-events';
import { missingScope, pipelinesSpaceContext } from '@/lib/code/pipelines-access';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

const FILE_MAX_CHARS = 200_000;
const MESSAGE_MAX_CHARS = 500;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await pipelinesSpaceContext(request, spaceId);
  if (!found.ok) return found.response;
  const { space, subject } = found.context;
  const auth = await bitbucketAuthFor(request, subject);
  const file = await readPipelineConfigFile(auth, space.repo.fullName, space.repo.branch);
  if (!file.ok) {
    logger.warn(
      '{actor} opened the pipeline file of the code space "{space}" ({repository}), but Bitbucket did not return it; the editor showed the error: {error}',
      {
        component: 'api/code/spaces/pipelines/config-file',
        ...(await whoIs(subject)),
        spaceId,
        space: space.name,
        repository: space.repo.fullName,
        error: file.error,
      }
    );
    return jsonError(502, 'bitbucket', file.error);
  }
  return NextResponse.json({ ref: file.ref, text: file.text });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await pipelinesSpaceContext(request, spaceId, { write: true });
  if (!found.ok) return found.response;
  const { space, subject, scopes } = found.context;
  const needs = missingScope(scopes, PIPELINES_FILE_SCOPE);
  if (needs) return jsonError(403, 'scope', needs);
  const body = await readJsonBody(request);
  const text = typeof body.text === 'string' ? body.text.replace(/\r\n?/g, '\n') : '';
  if (!text.trim()) return jsonError(400, 'invalid', 'The pipeline file is empty.');
  if (text.length > FILE_MAX_CHARS) return jsonError(413, 'invalid', 'The file is too long.');
  const message =
    (typeof body.message === 'string' ? body.message.trim().slice(0, MESSAGE_MAX_CHARS) : '') ||
    'Add bitbucket-pipelines.yml';
  const auth = await bitbucketAuthFor(request, subject);
  const committed = await commitPipelineConfigFile(
    auth,
    space.repo.fullName,
    space.repo.branch,
    text,
    message
  );
  if (!committed.ok) {
    logger.warn(
      '{actor} saved the pipeline file of the code space "{space}" ({repository}), but Bitbucket refused the commit to {branch}; the file is unchanged: {error}',
      {
        component: 'api/code/spaces/pipelines/config-file',
        ...(await whoIs(subject)),
        spaceId,
        space: space.name,
        repository: space.repo.fullName,
        branch: space.repo.branch,
        error: committed.error,
      }
    );
    return jsonError(502, 'bitbucket', committed.error);
  }
  recordAuditEvent({
    actorSubject: subject,
    action: 'code.pipelines.file.committed',
    targetKind: 'code_project',
    targetLabel: space.name,
    details: { spaceId, repository: space.repo.fullName, ref: committed.ref, message },
  });
  return NextResponse.json({ ref: committed.ref, url: committed.url });
}
