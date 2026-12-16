/**
 * why: the button is for after a fix. You read a failed run, saw what the
 * agent got wrong, fixed the instructions, and now want the same triggering
 * message put back through the corrected agent. So this starts a fresh run
 * from the old run's initial state (its trigger.* variables) and the agent as
 * it stands now. It deliberately does not resume the old run: that run's
 * snapshot is the version you just decided was wrong, and its conversation
 * was had under instructions that no longer exist. A new run, not a mutation
 * of the old one, also keeps the history honest: the failure stays on the
 * record next to the retry.
 *
 * security: owner or grantee, like the invoke route's session path: an
 * unexpired access grant (access-grants.ts) exists for this loop. The run
 * still executes on the owner's grants; triggered_by_subject records who
 * pressed the button. Anyone else, an admin reading someone else's run
 * included, gets a 404 here, not a 403.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { agentJobsQueue } from '@renkei/queue';
import { agentDefinitionOf } from '@renkei/agents';
import { createAgentRun, findInProgressRun } from '@renkei/agents/runs';
import { getSessionFromRequest } from '@/lib/session';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { who, whichAgentOf } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string; runId: string }> }
): Promise<NextResponse> {
  const { agentId, runId } = await params;
  if (!isUuid(agentId) || !isUuid(runId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  // security: access is structural on both halves: the caller must resolve to
  // the agent (owner, or grantee through an unexpired grant), and the run
  // must be that agent's, in this tenant.
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const store = getDataStore();
  const run = await store.agentRuns.findRestartSource({
    agentId,
    runId,
    ownerSubject: access.ownerSubject,
  });
  if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // why: a run still in flight would be racing itself. Let it finish or be
  // stopped first, so two runs never act on one message at once.
  if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting') {
    return NextResponse.json({ error: 'This run has not finished yet.' }, { status: 409 });
  }

  const agent = await store.agents.find(agentId, { ownerSubject: access.ownerSubject });
  if (!agent) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const raw = await request.text();
  let confirmed = false;
  if (raw.trim().length > 0) {
    try {
      const body: { confirm?: unknown } = JSON.parse(raw);
      confirmed = body.confirm === true;
    } catch {
      return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
    }
  }

  // why: the invoke route's guard, with the carve-out on the run being re-run
  // rather than the one about to start. An event agent already tolerates
  // several runs going at once (a burst of messages each started one), so
  // re-running one of its finished runs asks nothing extra. A scheduled,
  // manual, api or chained run is the case someone reruns expecting one thing
  // to happen, so a second one already going is worth a beat.
  if (run.triggerKind !== 'event' && !confirmed) {
    const inProgress = await findInProgressRun(agentId);
    if (inProgress) {
      return NextResponse.json(
        {
          error: `A run of this bot is already ${inProgress.status}.`,
          code: 'already-in-progress',
          runId: inProgress.id,
          status: inProgress.status,
        },
        { status: 409 }
      );
    }
  }

  const initialState =
    typeof run.initialState === 'object' &&
    run.initialState !== null &&
    !Array.isArray(run.initialState)
      ? { ...run.initialState }
      : undefined;

  const created = await createAgentRun(
    agentJobsQueue().producer,
    {
      agentId,
      ownerSubject: agent.ownerSubject,
      definition: agentDefinitionOf(agent),
      llmModelId: agent.llmModelId,
      // why: not the original trigger row. This run was started by a person
      // pressing a button, and the history should say so. The trigger's data
      // rides along in initialState, which is what the run reads.
      triggerId: null,
      triggerKind: 'manual',
      triggeredBySubject: session.subject,
      ...(initialState ? { initialState } : {}),
      // why: the same task again keeps its name, whoever or whatever gave it.
      ...(run.title ? { title: run.title } : {}),
    },
    { log: (message, meta) => logger.debug(message, meta) }
  );
  if (!created.ok) {
    const message =
      created.err.type === 'DAILY_RUN_CAP'
        ? 'This organization has reached its daily run limit.'
        : created.err.type === 'TOKEN_LIMIT'
          ? (created.err.message ?? "This bot's owner has reached their token limit.")
          : created.err.type === 'QUEUE_ERROR'
            ? 'The run could not be queued — try again shortly.'
            : 'The run could not be started.';
    return NextResponse.json({ error: message }, { status: 409 });
  }

  logger.info(
    '{actor} re-ran run {runId} of agent "{agent}" on the same input, as run {newRunId}',
    {
      component: 'web/agents',
      ...who(session),
      ...(await whichAgentOf({ agentId, agentName: agent.name, ownerSubject: agent.ownerSubject })),
      runId,
      newRunId: created.val.runId,
    }
  );
  return NextResponse.json({ runId: created.val.runId });
}
