/**
 * why: drafting used to run synchronously: the builder POSTed a description
 * and held a spinner open for up to 150 seconds of model time. Navigating
 * away threw the work away, a reload lost a result that had already arrived,
 * and the request was a long-lived connection through whatever proxies sit in
 * front of the app, the kind of thing that times out at sixty seconds
 * somewhere you cannot see. So this validates, writes an `agent_drafts` row,
 * enqueues a job and returns. The builder polls the draft, and the agents
 * worker calls back into `draft/[draftId]/run` to do the work. The answer is
 * durable either way, so leaving the page costs nothing.
 */

import { NextRequest, NextResponse } from 'next/server';
import { agentJobsQueue } from '@renkei/queue';
import { parseAgentDefinition } from '@renkei/agents';
import { getSessionFromRequest } from '@/lib/session';
import { createDraft, latestReadyDraft } from '@/lib/agents/draft-store';
import { getAgent } from '@/lib/agents/store';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { who, whichAgent } from '@/lib/log-actor';

import { tokenLimitRefusal } from '@/lib/token-limits/refusal';
export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const payload: {
    text?: unknown;
    current?: unknown;
    triggerVars?: unknown;
    suggestTriggers?: unknown;
    guardrails?: unknown;
    agentId?: unknown;
  } = typeof body === 'object' && body !== null ? body : {};
  if (typeof payload.text !== 'string' || payload.text.trim().length < 10) {
    return NextResponse.json(
      { error: 'Describe the bot in a sentence or two first.' },
      { status: 400 }
    );
  }

  const overLimit = await tokenLimitRefusal(session.subject, null);
  if (overLimit)
    return NextResponse.json({ error: overLimit, code: 'token-limit' }, { status: 429 });

  // why: the builder's current, possibly unsaved, instructions and tools are
  // kept on the row rather than re-read at run time: the model revises what
  // the user is looking at, not what was last saved.
  const current = parseAgentDefinition(payload.current);
  // security: an agent id is accepted only when it is one of this caller's
  // agents. It becomes the draft's scope, and the builder later offers the
  // draft on opening that agent.
  const agentId =
    typeof payload.agentId === 'string' && isUuid(payload.agentId)
      ? ((await getAgent(session.subject, payload.agentId))?.id ?? null)
      : null;

  const draftId = await createDraft({
    ownerSubject: session.subject,
    agentId,
    request: {
      text: payload.text.trim(),
      current: current ? { instructions: current.instructions, tools: current.tools } : null,
      triggerVars: Array.isArray(payload.triggerVars)
        ? JSON.parse(JSON.stringify(payload.triggerVars))
        : [],
      suggestTriggers: payload.suggestTriggers === true,
      guardrails: typeof payload.guardrails === 'string' ? payload.guardrails : null,
    },
  });

  // why: enqueued after the row exists, so a job can never arrive before the
  // draft it names. The reverse order would produce a job that looks like a
  // bug and is actually a race.
  const enqueued = await agentJobsQueue().producer.enqueue({
    source: 'agents',
    type: 'draft',
    payload: { draftId },
    // why: drafts for one person stay serial. Two at once would race for the
    // same builder and cost double the model time for one usable answer.
    orderingKey: `draft:${session.subject}`,
  });
  if (!enqueued.ok) {
    logger.error(
      '{actor} asked for an agent draft{forAgent}, but the drafting job was not queued; the builder will see no draft: {error}',
      {
        component: 'api/agents-draft',
        ...who(session),
        ...(agentId ? await whichAgent(agentId) : {}),
        forAgent: agentId ? ' revising an existing agent' : '',
        draftId,
        error: enqueued.err.message ?? 'unknown',
      }
    );
    return NextResponse.json(
      { error: 'Could not start drafting. Try again in a moment.' },
      { status: 503 }
    );
  }

  return NextResponse.json({ draftId, status: 'queued' }, { status: 202 });
}

/**
 * why: the builder asks this on open, so a draft that finished after someone
 * navigated away is offered rather than lost.
 *
 * invariant: `agentId` scopes it: a revision belongs to the agent it revises,
 * and a draft with no agent is for the next new one.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const requested = request.nextUrl.searchParams.get('agentId');
  const agentId = requested && isUuid(requested) ? requested : null;
  const draft = await latestReadyDraft(session.subject, agentId);
  return NextResponse.json({ draft });
}
