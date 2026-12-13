/**
 * The words of a draft update: the organization's model is shown the
 * facts of the period (updates.ts) and writes the note. With no model
 * to ask, or one that does not answer, the draft is the facts set out
 * plainly: a person edits it either way before it is posted.
 */

import { resolveAgentLlm } from '@renkei/agent-llm';
import { recordLlmCall } from '@renkei/agents/runs';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import type { ProjectView } from './plan';
import {
  plainUpdate,
  UPDATE_MAX_CHARS,
  UPDATE_SYSTEM,
  updatePrompt,
  type UpdateFacts,
} from './updates';

export async function writeUpdate(
  subject: string,
  project: Pick<ProjectView, 'id' | 'name' | 'goal' | 'targetDate'>,
  period: { start: string; end: string },
  facts: UpdateFacts
): Promise<string> {
  const plain = plainUpdate(facts);
  const attrs = {
    component: 'projects/update-draft',
    project: project.name,
    projectId: project.id,
  };
  try {
    const resolved = await resolveAgentLlm(null);
    if (!resolved.ok) return plain;
    const llm = resolved.val;
    const startedAt = Date.now();
    const completion = await llm.provider.complete({
      system: UPDATE_SYSTEM,
      messages: [
        { role: 'user', content: [{ type: 'text', text: updatePrompt(project, period, facts) }] },
      ],
      tools: [],
      maxTokens: Math.min(llm.maxOutputTokens, 1_024),
      ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
    });
    if (!completion.ok) {
      logger.warn(
        'the model did not write the update of the project "{project}" for {actor}; the draft is the plain facts: {error}',
        {
          ...attrs,
          ...(await whoIs(subject)),
          error: completion.err.message ?? completion.err.type,
        }
      );
      return plain;
    }
    await recordLlmCall({
      subject,
      agentId: null,
      purpose: 'project_update',
      inputTokens: completion.val.usage.inputTokens,
      outputTokens: completion.val.usage.outputTokens,
      durationMs: Date.now() - startedAt,
      model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
    });
    const text = completion.val.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('')
      .trim()
      .slice(0, UPDATE_MAX_CHARS);
    return text || plain;
  } catch (error) {
    logger.warn(
      'writing the update of the project "{project}" for {actor} failed; the draft is the plain facts: {error}',
      {
        ...attrs,
        ...(await whoIs(subject)),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return plain;
  }
}
