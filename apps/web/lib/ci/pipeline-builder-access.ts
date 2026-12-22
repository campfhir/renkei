/**
 * The lines every pipeline builder route starts with: the session and the
 * person's access to the code space (codeSpaceContext), the host the
 * repository is on, the repository's record — which the space may show
 * once its owner was seen to read the repository there (repository.ts) —
 * and — for a save or a pull request — that the person
 * is an editor and the organization not read-only. Not codeSpaceContext's
 * own `write` option: that gates on the sandbox worker, which the builder
 * never touches.
 */

import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import type { CiRepositoryRecord } from '@renkei/db';
import type { Host } from '@renkei/ci-blocks';
import { getOrgSettings } from '@renkei/settings';
import { jsonError } from '@/lib/chat/route-support';
import { grantScopes } from '@/lib/code/access';
import { codeSpaceContext } from '@/lib/code/route-access';
import { getOrigin } from '@/lib/get-origin';
import { environmentOfBranch } from './environment-rules';
import { repositoryEnvironments } from './environments';
import { openRepository } from './repository';
import { hostOf, onBranch, type CodeRepoSpace } from './pipeline-builder';

export interface BuilderContext {
  space: CodeRepoSpace;
  subject: string;
  origin: string;
  host: Host;
  /** What the space's pipelines, environments and deployments hang from. */
  repository: CiRepositoryRecord;
  canEdit: boolean;
  /** What the person's connection to the host carries; null when not connected. */
  scopes: string[] | null;
}

export async function builderContext(
  request: NextRequest,
  spaceId: string,
  options: { write?: boolean } = {}
): Promise<{ ok: true; context: BuilderContext } | { ok: false; response: NextResponse }> {
  const ready = await codeSpaceContext(request, spaceId);
  if (!ready.ok) return ready;
  const { session, access, space } = ready.context;
  const host = space.repo ? hostOf(space.repo.provider) : null;
  if (!space.repo || !host) {
    return {
      ok: false,
      response: jsonError(409, 'host', 'Only a Bitbucket or GitHub repository has a pipeline.'),
    };
  }
  const canEdit = access.role !== 'viewer';
  if (options.write) {
    if (!canEdit) {
      return {
        ok: false,
        response: jsonError(403, 'read-only', 'Only editors can change this space’s pipeline.'),
      };
    }
    const settings = await getOrgSettings();
    if (settings.ok && settings.val.readOnly) {
      return {
        ok: false,
        response: jsonError(403, 'read-only', 'The organization is in read-only mode.'),
      };
    }
  }
  const got = await getOrigin(request);
  const origin = got.ok ? got.val : '';
  const opened = await openRepository({ subject: session.subject, origin }, space, new Date());
  if (!opened.ok) return { ok: false, response: jsonError(403, 'repository', opened.error) };
  return {
    ok: true,
    context: {
      space: { ...space, repo: space.repo },
      subject: session.subject,
      origin,
      host,
      repository: opened.repository,
      canEdit,
      scopes: options.write ? await grantScopes(session.subject, space.repo.provider) : null,
    },
  };
}

export interface BranchContext extends BuilderContext {
  /** The branch asked about; `space.repo.branch` is it too. */
  branch: string;
  /** The environment the branch is assigned to. */
  environment: string;
  production: boolean;
}

/** The branch a request names, in its query (`?branch=`); null when it names none. */
export function branchAsked(request: NextRequest): string | null {
  const branch = request.nextUrl.searchParams.get('branch')?.trim() ?? '';
  return branch && branch.length <= 200 ? branch : null;
}

/**
 * builderContext for a route about one branch's pipeline: the branch is
 * named in the query and must be assigned to one of the space's
 * environments, since the environment is what its pipeline deploys.
 */
export async function branchContext(
  request: NextRequest,
  spaceId: string,
  options: { write?: boolean } = {}
): Promise<{ ok: true; context: BranchContext } | { ok: false; response: NextResponse }> {
  const found = await builderContext(request, spaceId, options);
  if (!found.ok) return found;
  const branch = branchAsked(request);
  if (!branch) {
    return {
      ok: false,
      response: jsonError(400, 'branch', 'Name the branch whose pipeline this is.'),
    };
  }
  const environment = environmentOfBranch(
    await repositoryEnvironments(found.context.repository.id),
    branch
  );
  if (!environment) {
    return {
      ok: false,
      response: jsonError(
        409,
        'unassigned',
        `${branch} is not assigned to an environment; assign it on the space’s Environments page first.`
      ),
    };
  }
  return {
    ok: true,
    context: {
      ...found.context,
      space: onBranch(found.context.space, branch),
      branch,
      environment: environment.name,
      production: environment.production,
    },
  };
}
