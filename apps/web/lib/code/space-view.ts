/**
 * A code space page's data: everything a chat space's page shows
 * (lib/chat/space-view.ts), plus the repository's checkout as the
 * worker sees it right now and the names of the space's variables.
 *
 * In three pieces, because they come from three places at three speeds.
 * `loadCodeSpaceCore` is the database alone — the space, its chats,
 * its spend — and is what the page paints first. `loadCodeCheckoutState`
 * (the sandbox worker: the clone's row), `loadCodeEnvironment` (the
 * sandbox worker again: the variables' names) and `loadCodeReadme` (the
 * repository's git host) each cross the network, so the page streams
 * each of them in behind its own Suspense boundary rather than holding
 * the whole page for the slowest. `loadCodeSpaceView` joins them all
 * for the JSON route that polls a clone. `loadCodePipelineRuns` (the git
 * host again) is the Actions or Pipelines tab's, streamed in the same
 * way and not part of the JSON.
 */

import type { SpaceAccess } from '@/lib/chat/access';
import { loadSpaceView, type SpaceView } from '@/lib/chat/space-view';
import { getSpaceRow, type SpaceRow } from '@/lib/chat/spaces';
import { sandboxWorkspacesEnabled } from '@renkei/sandbox-client';
import { getPublicBaseUrl, getWorkspaceLimitBytes } from '@renkei/settings';
import { WORKSPACE_DEFAULT_MAX_BYTES } from '@renkei/connector-sandbox';
import { GITHUB } from '@renkei/provider-grants';
import { hostAdapterFor, type HostPipelineRun } from './repo-host';
import { bitbucketAuthOf, readReadme as readBitbucketReadme } from './bitbucket-browse';
import { githubAuthOf, readReadme as readGitHubReadme } from './github-browse';
import { spaceEnv, spaceWorkspace } from './spaces';
import { codeSpaceTarget } from './scope';
import { latestSizeRequest, type SizeRequestView } from './size-requests';
import { loadCodeSpaceUsage, type CodeSpaceUsage } from './usage';

export interface CodeCheckoutState {
  workspace: {
    id: string;
    status: 'cloning' | 'ready' | 'failed';
    error: string | null;
    branch: string;
    sizeBytes: number;
    expiresAt: string;
  } | null;
  /** What this space's checkout may grow to: the org's limit, or a larger approved one. */
  sizeLimitBytes: number;
  /** The space's newest request for a larger checkout, whatever its state. */
  sizeRequest: SizeRequestView | null;
}

export interface CodeEnvVariableView {
  name: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export interface CodeSpaceView extends SpaceView {
  code: CodeCheckoutState & {
    repoFullName: string;
    /** ATLASSIAN_BITBUCKET or GITHUB (@renkei/provider-grants) — which host the repository lives on. */
    repoProvider: string;
    branch: string;
    env: CodeEnvVariableView[];
    /** The deployment runs code workspaces at all. */
    enabled: boolean;
    /** The repository's README on the space's branch, as Markdown, read from its git host. */
    readme: { path: string; text: string } | null;
    /** Token spend: the space's total and each of its chats' own (usage.ts). */
    usage: CodeSpaceUsage;
  };
}

/** The page's first paint: the space from the database, nothing over the network. */
export interface CodeSpaceCore {
  view: SpaceView;
  space: SpaceRow & { repo: NonNullable<SpaceRow['repo']> };
  repoFullName: string;
  repoProvider: string;
  branch: string;
  enabled: boolean;
  usage: CodeSpaceUsage;
}

export async function loadCodeSpaceCore(
  viewerSubject: string,
  spaceId: string,
  access: SpaceAccess
): Promise<CodeSpaceCore | null> {
  const space = await getSpaceRow(spaceId);
  if (!space || space.kind !== 'code' || !space.repo) return null;
  const [view, usage, enabled] = await Promise.all([
    loadSpaceView(viewerSubject, spaceId, access),
    loadCodeSpaceUsage(spaceId),
    sandboxWorkspacesEnabled(),
  ]);
  if (!view) return null;
  return {
    view,
    space: { ...space, repo: space.repo },
    repoFullName: space.repo.fullName,
    repoProvider: space.repo.provider,
    branch: space.repo.branch,
    enabled,
    usage,
  };
}

/** The clone as the sandbox worker has it, with the space's size limit and its newest size request. */
export async function loadCodeCheckoutState(space: SpaceRow): Promise<CodeCheckoutState> {
  const [workspace, limit, sizeRequest] = await Promise.all([
    spaceWorkspace(space),
    getWorkspaceLimitBytes(codeSpaceTarget(space.id).subject),
    latestSizeRequest(space.id),
  ]);
  return {
    workspace: workspace
      ? {
          id: workspace.id,
          status: workspace.status,
          error: workspace.error,
          branch: workspace.branch,
          sizeBytes: workspace.sizeBytes,
          expiresAt: workspace.expiresAt,
        }
      : null,
    sizeLimitBytes: limit.ok ? limit.val : WORKSPACE_DEFAULT_MAX_BYTES,
    sizeRequest,
  };
}

/** The names of the space's variables, from the sandbox worker. Never their values. */
export async function loadCodeEnvironment(space: SpaceRow): Promise<CodeEnvVariableView[]> {
  const env = await spaceEnv(space);
  return env.map((variable) => ({
    name: variable.name,
    updatedAt: variable.updatedAt,
    lastUsedAt: variable.lastUsedAt,
  }));
}

/** The repository's README on the space's branch, from its git host, with the viewer's own access. */
export async function loadCodeReadme(
  viewerSubject: string,
  space: SpaceRow
): Promise<{ path: string; text: string } | null> {
  if (!space.repo) return null;
  const origin = getPublicBaseUrl() ?? '';
  return space.repo.provider === GITHUB
    ? readGitHubReadme(
        githubAuthOf({ subject: viewerSubject, origin }),
        space.repo.fullName,
        space.repo.branch
      )
    : readBitbucketReadme(
        bitbucketAuthOf({ subject: viewerSubject, origin }),
        space.repo.fullName,
        space.repo.branch
      );
}

/**
 * The newest runs across the whole repository, every branch, from its git
 * host with the viewer's own access, and when they were read — what the
 * tab measures a running run's time against. The host's refusal is the
 * error, for the tab to say; a host the app has no adapter for has none.
 */
export async function loadCodePipelineRuns(
  viewerSubject: string,
  space: SpaceRow
): Promise<{ runs: HostPipelineRun[]; error: string | null; readAt: number }> {
  const adapter = space.repo
    ? hostAdapterFor(space.repo.provider, {
        subject: viewerSubject,
        origin: getPublicBaseUrl() ?? '',
      })
    : null;
  if (!space.repo || !adapter) {
    return { runs: [], error: 'This repository’s host has no runs to read.', readAt: Date.now() };
  }
  const result = await adapter.listPipelineRuns(space.repo.fullName, { max: 30 });
  return {
    runs: result.ok ? result.runs : [],
    error: result.ok ? null : result.error,
    readAt: Date.now(),
  };
}

export async function loadCodeSpaceView(
  viewerSubject: string,
  spaceId: string,
  access: SpaceAccess
): Promise<CodeSpaceView | null> {
  const core = await loadCodeSpaceCore(viewerSubject, spaceId, access);
  if (!core) return null;
  const [checkout, env, readme] = await Promise.all([
    loadCodeCheckoutState(core.space),
    loadCodeEnvironment(core.space),
    loadCodeReadme(viewerSubject, core.space),
  ]);
  return {
    ...core.view,
    code: {
      ...checkout,
      repoFullName: core.repoFullName,
      repoProvider: core.repoProvider,
      branch: core.branch,
      env,
      enabled: core.enabled,
      readme,
      usage: core.usage,
    },
  };
}
