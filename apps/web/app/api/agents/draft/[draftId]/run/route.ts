/**
 * why: called by the agents worker, never by a browser. The work stayed here
 * rather than moving into the worker because drafting needs the caller's tool
 * catalog, which is built by running the whole MCP registration for a
 * specific user against this app's own module graph. Porting it would mean
 * two copies of a thing that must not drift. The worker supplies a durable
 * queue, retries, and a process that does not care whether anyone is still
 * looking at the page, and calls this over the same internal URL it already
 * uses for MCP.
 *
 * security: authentication is the bearer token the worker mints to act as a
 * run's owner at the MCP endpoint, with `application: 'agent'`, rather than a
 * new shared secret. The token names a subject, and drafting must run with
 * the draft owner's catalog. A token for the wrong subject cannot draft as
 * the right one, because the subject is read from the token and matched
 * against the row.
 */

import { NextRequest, NextResponse } from 'next/server';
import { parseAgentDefinition } from '@renkei/agents';
import { getBearerToken, resolveAccessToken } from '@/lib/mcp-token';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { claimDraft, finishDraft, getDraft } from '@/lib/agents/draft-store';
import { listAgentNames } from '@/lib/agents/store';
import { draftAgentFromProse, type TriggerVarInfo } from '@/lib/agents/draft-from-prose';
import { logger } from '@/lib/logger';
import { whoIs, whichAgent } from '@/lib/log-actor';

/** why: the older form of an entry was a bare string, and is still accepted. */
function parseTriggerVars(value: unknown): TriggerVarInfo[] {
  if (!Array.isArray(value)) return [];
  const parsed: TriggerVarInfo[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && entry.length <= 128) {
      parsed.push({
        name: entry,
        description: 'Provided by a trigger when the automation starts.',
      });
    } else if (typeof entry === 'object' && entry !== null) {
      const candidate: { name?: unknown; description?: unknown } = entry;
      if (
        typeof candidate.name === 'string' &&
        candidate.name.length > 0 &&
        candidate.name.length <= 128
      ) {
        parsed.push({
          name: candidate.name,
          description:
            typeof candidate.description === 'string' && candidate.description
              ? candidate.description.slice(0, 400)
              : 'Provided by a trigger when the automation starts.',
        });
      }
    }
  }
  return parsed;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ draftId: string }> }
): Promise<NextResponse> {
  const { draftId } = await params;

  const token = getBearerToken(request);
  if (!token) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });
  const record = await resolveAccessToken(token, 'agent');
  if (!record) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });

  // security: owner-scoped by the token's subject. This is what stops a token
  // minted for one person from drafting with another person's tool catalog.
  const draft = await getDraft(record.subject, draftId);
  if (!draft) return NextResponse.json({ error: 'No such draft' }, { status: 404 });

  // invariant: the claim is the idempotency guard. A redelivered queue row,
  // or a second replica racing the first, finds the row already running and
  // stops, rather than spending a second model call on the same answer.
  if (!(await claimDraft(draftId))) {
    return NextResponse.json({ status: draft.status, alreadyClaimed: true });
  }

  try {
    const current = parseAgentDefinition(draft.request.current);
    const suggestTriggers = draft.request.suggestTriggers;

    // security: agent-finished trigger targets come from the database, not
    // the stored request. A drafted callerAgentId ends up saved on a trigger,
    // so the name-to-id mapping must only ever cover agents this caller owns
    // now.
    const otherAgents = suggestTriggers ? await listAgentNames(record.subject) : [];

    const tools = await listAvailableTools(record.subject);
    const drafted = await draftAgentFromProse(draft.request.text, tools, {
      current,
      triggerVars: parseTriggerVars(draft.request.triggerVars),
      suggestTriggers,
      otherAgents,
      guardrails: draft.request.guardrails,
    });

    if ('error' in drafted) {
      await finishDraft(draftId, {
        status: 'failed',
        error: drafted.error,
        detail: drafted.detail ?? null,
      });
      return NextResponse.json({ status: 'failed' });
    }

    await finishDraft(draftId, { status: 'succeeded', result: drafted });
    return NextResponse.json({ status: 'succeeded' });
  } catch (error) {
    // why: the row must not be left claimed. A draft stuck in `running` can
    // never be retried, and the builder would poll it until it gave up.
    // Recording the failure is what turns a crash into something a person can
    // read.
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      'the agent draft for {actor} crashed while being written; it is marked failed so the builder stops waiting: {error}',
      {
        component: 'api/agents-draft-run',
        ...(await whoIs(record.subject)),
        ...(draft.agentId ? await whichAgent(draft.agentId) : {}),
        draftId,
        error: message,
      }
    );
    await finishDraft(draftId, { status: 'failed', error: message });
    // why: 500 so the queue records a failure too. The row is already
    // terminal, so the retry finds it claimed and stops. The job's error is
    // the trail.
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
