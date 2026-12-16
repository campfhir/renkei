/**
 * A push made from a local chat's code pane: the current branch to
 * origin, by the person's own git on their machine with their own login
 * (an SSH key, a credential helper), as from a terminal there; never
 * forced (lib/code/local/pane.ts). `{ branch? }` names the remote branch.
 * While the machine is away there is nothing to push from.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { asRecord, isString } from '@renkei/guards';
import { readJsonBody } from '@/lib/chat/route-support';
import { panePush } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export const maxDuration = 330;

export async function POST(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const { session, target } = ready;
  const body = asRecord(await readJsonBody(request));
  const branch = isString(body.branch) && body.branch.trim() ? body.branch.trim() : '';
  const pushed = await panePush(target, branch ? { branch } : {});
  if (!pushed.ok) {
    if (pushed.err.code !== 'machine-offline') {
      logger.warn(
        '{actor} pushed from a local chat’s code pane, but git on their machine refused; nothing was pushed: {error}',
        { component: 'web/code/local', ...who(session), ...target, error: pushed.err.message }
      );
    }
    return paneError(pushed.err);
  }
  logger.info(
    '{actor} pushed {branch} to origin {remoteBranch} from their machine through a local chat’s code pane',
    {
      component: 'web/code/local',
      ...who(session),
      ...target,
      branch: pushed.val.branch,
      remoteBranch: pushed.val.remoteBranch,
    }
  );
  return NextResponse.json(pushed.val);
}
