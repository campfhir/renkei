/**
 * why: the agent is analyzed as saved, on purpose: describing unsaved edits
 * would pin a summary to steps that may never be saved. The builder offers
 * this re-check beside the notes so a rule change in the checker, or a fixed
 * model config, can be re-applied without editing anything.
 */

import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { generateAgentDescription } from '@/lib/agents/describe';
import { markDescriptionStale } from '@/lib/agents/store';

/**
 * why: 5 minutes allows the 3-minute LLM generation plus overhead for request
 * setup, cleanup and database operations.
 *
 * vendor: only applies to serverless and edge deployments.
 */
export const maxDuration = 300;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
): Promise<NextResponse> {
  const { agentId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const agent = access.agent;

  // why: 'stale' is what the polling clients watch. Set before the response,
  // it starts their spinner on the very next poll.
  await markDescriptionStale(agentId);

  after(() =>
    generateAgentDescription({
      id: agent.id,
      name: agent.name,
      instructions: agent.instructions,
      tools: agent.tools,
      triggers: agent.triggers.map((trigger) => trigger.draft),
      llmModelId: agent.llmModelId,
      guardrails: agent.guardrails,
    })
  );

  return NextResponse.json({ descriptionPending: true }, { status: 202 });
}
