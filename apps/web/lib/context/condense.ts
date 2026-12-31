/**
 * A shorter version of a context document, written by the organization's
 * model: what a person has told Renkei about themselves
 * (@renkei/agents/person-context) is carried by every prompt of theirs, so
 * a long one is condensed once, when it changes, and the prompts carry
 * that instead of the whole document.
 *
 * The call is the platform's own upkeep, on the organization's default
 * model. Its tokens go on the ledger under the purpose its caller names
 * (`user_context`: the person's, on their usage pages under its own row),
 * which counts against nobody's limit.
 */

import { resolveAgentLlm, type ResolvedLlm } from '@renkei/agent-llm';
import { recordLlmCall, type RecordLlmCallInput } from '@renkei/agents/runs';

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
  /** Whose tokens these are on the ledger. */
  subject: string;
  purpose: Extract<RecordLlmCallInput['purpose'], 'user_context'>;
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
  await recordLlmCall({
    subject: input.subject,
    agentId: null,
    purpose: input.purpose,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    durationMs: Date.now() - startedAt,
    ...(usage.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: usage.cacheReadInputTokens }
      : {}),
    ...(usage.cacheWriteInputTokens !== undefined
      ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
      : {}),
    model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
  });
  const text = completion.val.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
  if (!text) throw new Error('the model returned nothing');
  return text.length > CONDENSED_MAX_CHARS ? `${text.slice(0, CONDENSED_MAX_CHARS - 1)}…` : text;
}
