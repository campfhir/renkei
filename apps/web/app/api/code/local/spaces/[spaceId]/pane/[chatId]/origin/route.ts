/**
 * The repository a local chat's folder pushes to (lib/code/local/origin-view.ts):
 * the branch as the machine's git has it, and, when origin is on GitHub
 * or Bitbucket, what the person's own connected account sees there. The
 * push itself stays the machine's (../push); this only looks.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { paneState } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';
import { hostOfOrigin } from '@/lib/code/local/origin-host';
import type { OriginView } from '@/lib/code/local/origin-view';
import { hostAdapterFor } from '@/lib/code/repo-host';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const state = await paneState(ready.target);
  if (!state.ok) return paneError(state.err);
  const { repo, branch, upstream, ahead, behind, origin } = state.val;
  const view: OriginView = { repo, branch, upstream, ahead, behind, origin, host: null };
  const host = repo ? hostOfOrigin(origin) : null;
  if (!host) return NextResponse.json(view);

  const appOrigin = await getOrigin(request);
  const adapter = hostAdapterFor(host.provider, {
    subject: ready.session.subject,
    origin: appOrigin.ok ? appOrigin.val : '',
  });
  if (!adapter) return NextResponse.json(view);
  const [pulls, runs] = await Promise.all([
    adapter.listPullRequests(host.fullName, { state: 'open', max: 25 }),
    branch
      ? adapter.listPipelineRuns(host.fullName, { branch, max: 1 })
      : Promise.resolve({ ok: true as const, runs: [] }),
  ]);
  if (!pulls.ok) {
    logger.info(
      '{actor} opened a local chat whose folder pushes to {repository} on {host}, but their account there could not read it: {error}',
      {
        component: 'api/code/local/pane/origin',
        ...who(ready.session),
        spaceId: ready.target.spaceId,
        chatId: ready.target.chatId,
        repository: host.fullName,
        host: host.hostName,
        error: pulls.error,
      }
    );
  }
  view.host = {
    ...host,
    reachable: pulls.ok,
    error: pulls.ok ? null : pulls.error,
    pullRequest: pulls.ok
      ? (pulls.pullRequests.find((pull) => pull.sourceBranch === branch) ?? null)
      : null,
    openPullRequests: pulls.ok ? pulls.pullRequests.length : 0,
    run: runs.ok ? (runs.runs[0] ?? null) : null,
  };
  return NextResponse.json(view);
}
