/**
 * Which of a person's bots takes a deliverable when their rule is that
 * their bots take the lead. One bot is that bot. Among several, the
 * organization's model is shown the work and what each bot is for and
 * names one, or none when the work suits none of them; with no model to
 * ask, nobody is chosen and the work stays with the person. The bot
 * chosen still decides for itself whether the work is its to do.
 */

import { resolveAgentLlm, type LlmToolDef } from '@renkei/agent-llm';
import { recordLlmCall } from '@renkei/agents/runs';
import { isRecord } from '@renkei/guards';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { leadChoice, leadPrompt, type ProjectBotView } from './bots';
import type { DoneWhenItem } from './sign-off';

const CHOOSE_TOOL = 'choose_bot';
const CHOOSE_DEF: LlmToolDef = {
  name: CHOOSE_TOOL,
  description: 'Name the bot that should take this work, or none of them.',
  inputSchema: {
    type: 'object',
    properties: {
      bot: {
        type: 'string',
        description: 'The id of the bot the work suits best, or "none" when it suits none of them.',
      },
    },
    required: ['bot'],
  },
};
const SYSTEM =
  'You hand a piece of project work to one of a person’s bots. Each bot is listed with what it is for. Choose the one the work clearly suits. If it suits none of them, answer "none": the person will do it themselves.';

export async function pickLeadBot(
  ownerSubject: string,
  deliverable: { name: string; milestone: string; doneWhen: readonly DoneWhenItem[] },
  candidates: readonly ProjectBotView[]
): Promise<string | null> {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].agentId;
  const attrs = { component: 'projects/lead-bot', deliverable: deliverable.name };
  try {
    const resolved = await resolveAgentLlm(null);
    if (!resolved.ok) return null;
    const llm = resolved.val;
    const startedAt = Date.now();
    const completion = await llm.provider.complete({
      system: SYSTEM,
      messages: [
        { role: 'user', content: [{ type: 'text', text: leadPrompt(deliverable, candidates) }] },
      ],
      tools: [CHOOSE_DEF],
      toolChoice: { name: CHOOSE_TOOL },
      maxTokens: Math.min(llm.maxOutputTokens, 256),
      ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
    });
    if (!completion.ok) {
      logger.warn(
        'the model did not say which of the bots of {actor} should take "{deliverable}"; it stays with them: {error}',
        {
          ...attrs,
          ...(await whoIs(ownerSubject)),
          error: completion.err.message ?? completion.err.type,
        }
      );
      return null;
    }
    await recordLlmCall({
      subject: ownerSubject,
      agentId: null,
      purpose: 'project_lead',
      inputTokens: completion.val.usage.inputTokens,
      outputTokens: completion.val.usage.outputTokens,
      durationMs: Date.now() - startedAt,
      model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
    });
    const call = completion.val.content.find(
      (block) => block.type === 'tool_use' && block.name === CHOOSE_TOOL
    );
    const input = call?.type === 'tool_use' ? call.input : null;
    return leadChoice(candidates, isRecord(input) ? input.bot : null);
  } catch (error) {
    logger.warn(
      'choosing which of the bots of {actor} should take "{deliverable}" failed; it stays with them: {error}',
      {
        ...attrs,
        ...(await whoIs(ownerSubject)),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return null;
  }
}
