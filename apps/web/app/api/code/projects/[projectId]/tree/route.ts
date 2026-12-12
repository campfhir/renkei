/**
 * One directory of the project's repository, for the tree on its page — or,
 * under `/chats/[chatId]/`, of that chat's worktree:
 * entries with kind and size, directories first. From the checkout on
 * the sandbox once there is one (`source: 'checkout'` — what the chats
 * actually work in, uncommitted changes included); before that, from
 * the repository's git host on the project's branch (`source:
 * 'bitbucket'` or `'github'`), so the shape of the repository is there
 * to look at without cloning anything. Any member may look; the page
 * asks for each folder as it is opened.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { clientFailure, sandboxWorkspacesEnabled, sbWorkspaceLs } from '@renkei/sandbox-client';
import { GITHUB } from '@renkei/provider-grants';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getProjectRow } from '@/lib/chat/projects';
import { bitbucketAuthFor, listSource as listBitbucketSource } from '@/lib/code/bitbucket-browse';
import { githubAuthFor, listSource as listGitHubSource } from '@/lib/code/github-browse';
import { resolveChatScope } from '@/lib/code/route-access';
import { projectWorkspace } from '@/lib/code/projects';
import { codeProjectTarget } from '@/lib/code/scope';
import { logger } from '@/lib/logger';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; chatId?: string }> }
): Promise<Response> {
  const { projectId, chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveResourceAccess(session.subject, 'chat_project', projectId);
  if (!access) return jsonError(404, 'not-found', 'No such project');
  const project = await getProjectRow(projectId);
  if (!project || project.kind !== 'code' || !project.repo)
    return jsonError(404, 'not-found', 'No such project');
  const path = new URL(request.url).searchParams.get('path') ?? '';
  const scope = await resolveChatScope(session.subject, project, chatId, { write: false });
  if (!scope.ok) return scope.response;

  const workspace = (await sandboxWorkspacesEnabled())
    ? await projectWorkspace(project, scope.workspaceId)
    : null;
  if (workspace?.status === 'ready' && scope.workspaceId) {
    const listed = await sbWorkspaceLs(codeProjectTarget(projectId), {
      id: scope.workspaceId,
      path,
    });
    if (!listed.ok) {
      const failure = clientFailure(listed.err);
      if (failure.status !== 400 && failure.status !== 404) {
        logger[failure.status >= 500 ? 'error' : 'warn'](
          'Sandbox request failed ({status}): {error}',
          {
            component: 'api/code/projects/tree',
            subject: session.subject,
            projectId,
            chatId,
            operation: 'listed',
            status: failure.status,
            error:
              'message' in listed.err && listed.err.message ? listed.err.message : failure.message,
          }
        );
      }
      return jsonError(failure.status, 'tree', failure.message);
    }
    const entries = [...listed.val.entries].sort((a, b) => {
      const rank = (kind: string) => (kind === 'dir' ? 0 : 1);
      return rank(a.kind) - rank(b.kind) || a.path.localeCompare(b.path);
    });
    return NextResponse.json({
      path: listed.val.path,
      entries,
      source: 'checkout',
      branch: workspace.branch,
    });
  }

  const isGitHub = project.repo.provider === GITHUB;
  const listed = isGitHub
    ? await listGitHubSource(
        await githubAuthFor(request, session.subject),
        project.repo.fullName,
        project.repo.branch,
        path
      )
    : await listBitbucketSource(
        await bitbucketAuthFor(request, session.subject),
        project.repo.fullName,
        project.repo.branch,
        path
      );
  if (!listed.ok) return jsonError(409, 'tree', listed.error);
  return NextResponse.json({
    path,
    entries: listed.entries,
    source: isGitHub ? 'github' : 'bitbucket',
    branch: listed.ref,
  });
}
