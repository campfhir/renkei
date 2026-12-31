/**
 * A shorter version of a context document, written by the organization's
 * model: what a person has told Renkei about themselves
 * (@renkei/agents/person-context) is carried by every prompt of theirs, so
 * a long one is condensed once, when it changes, and the prompts carry
 * that instead of the whole document.
 *
 * A team's context (@renkei/agents/team-context) is shortened the same way,
 * each time it changes, under the organization's own wording.
 *
 * The call is the platform's own upkeep, on the organization's default
 * model. Its tokens go on the ledger where its caller says: a person's
 * document as theirs, under `user_context`; a team's as the
 * organization's, under `team_context`. Neither counts against anyone's
 * limit.
 */

import { resolveAgentLlm, type ResolvedLlm } from '@renkei/agent-llm';
import { recordBackgroundCall, recordLlmCall } from '@renkei/agents/runs';

/** The longest a condensed version may be. */
export const CONDENSED_MAX_CHARS = 1_500;

/** What the model is told when the organization has not said otherwise. */
export const DEFAULT_CONDENSE_PROMPT =
  'You shorten a context document so an assistant can carry it in every conversation. Keep what changes how the ' +
  'assistant should help: who this is, what they work on and toward, the systems and words they use, how they want ' +
  'answers written, and standing do’s and don’ts. Drop pleasantries, history and anything said twice. Keep their ' +
  `own terms. Write plain short lines or bullets, in the language of the document, under ${CONDENSED_MAX_CHARS} ` +
  'characters. Reply with the shortened document only.';

export interface CondenseInput {
  markdown: string;
  /**
   * Whose tokens these are on the ledger: a person's, under `user_context`
   * on their own usage, or the organization's, under `team_context`.
   */
  ledger: { purpose: 'user_context'; subject: string } | { purpose: 'team_context' };
  /** The model, when the caller has one; the organization's default otherwise. */
  llm?: ResolvedLlm;
  prompt?: string;
}

/** The shorter version, or null when no model is set up. Throws when the model fails. */
export async function condenseContext(input: CondenseInput): Promise<string | null> {
  let llm = input.llm;
  if (!llm) {
    const resolved = await resolveAgentLlm(null);
    if (!resolved.ok) return null;
    llm = resolved.val;
  }
  const startedAt = Date.now();
  const completion = await llm.provider.complete({
    system: input.prompt ?? DEFAULT_CONDENSE_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: input.markdown }] }],
    tools: [],
    maxTokens: llm.maxOutputTokens,
    ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
  });
  if (!completion.ok) throw new Error(completion.err.message ?? 'the model failed');
  const usage = completion.val.usage;
  const spent = {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...(usage.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: usage.cacheReadInputTokens }
      : {}),
    ...(usage.cacheWriteInputTokens !== undefined
      ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
      : {}),
  };
  const model = { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId };
  const durationMs = Date.now() - startedAt;
  if (input.ledger.purpose === 'team_context') {
    await recordBackgroundCall({ purpose: 'team_context', usage: spent, model, durationMs });
  } else {
    await recordLlmCall({
      subject: input.ledger.subject,
      agentId: null,
      purpose: 'user_context',
      ...spent,
      model,
      durationMs,
    });
  }
  const text = completion.val.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
  if (!text) throw new Error('the model returned nothing');
  return text.length > CONDENSED_MAX_CHARS ? `${text.slice(0, CONDENSED_MAX_CHARS - 1)}…` : text;
}
