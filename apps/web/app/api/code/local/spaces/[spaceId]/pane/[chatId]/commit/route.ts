/**
 * A commit made from a local chat's code pane: on its owner's machine,
 * with their own git, as their git config says who they are
 * (lib/code/local/pane.ts). `{ message, paths?, newBranch? }` as a
 * repository's `…/commit` takes it, and the same answer: `{ branch, sha, subject }`.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { asRecord, isString } from '@renkei/guards';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { pagePath } from '@/lib/code/local/files';
import { paneCommit } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

const MAX_PATHS = 500;

export async function POST(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const { session, target } = ready;
  const body = asRecord(await readJsonBody(request));
  const message = isString(body.message) ? body.message.trim() : '';
  if (!message) return jsonError(400, 'invalid', 'Write a commit message.');
  const rawPaths = Array.isArray(body.paths) ? body.paths : [];
  if (rawPaths.length > MAX_PATHS) {
    return jsonError(400, 'invalid', `At most ${MAX_PATHS} paths in one commit.`);
  }
  const paths: string[] = [];
  for (const raw of rawPaths) {
    const path = pagePath(raw);
    if (!path) return jsonError(400, 'invalid', 'That is not a file in the space.');
    paths.push(path);
  }
  const newBranch = isString(body.newBranch) && body.newBranch.trim() ? body.newBranch.trim() : '';
  const committed = await paneCommit(target, {
    message,
    paths,
    ...(newBranch ? { newBranch } : {}),
  });
  if (!committed.ok) {
    if (committed.err.code !== 'machine-offline') {
      logger.warn(
        '{actor} committed from a local chat’s code pane, but git on their machine refused; nothing was committed: {error}',
        { component: 'web/code/local', ...who(session), ...target, error: committed.err.message }
      );
    }
    return paneError(committed.err);
  }
  logger.info(
    '{actor} committed {sha} on {branch} on their machine from a local chat’s code pane',
    {
      component: 'web/code/local',
      ...who(session),
      ...target,
      sha: committed.val.sha,
      branch: committed.val.branch,
      paths: paths.length,
    }
  );
  return NextResponse.json(committed.val);
}
