/**
 * The prompts a chat suggests over its box (composer.tsx): up to three
 * things the person might ask next, written by the chat's model from the
 * conversation so far.
 *
 * A set belongs to the message it was written after. It is kept sealed
 * under the chat's key (`chat_suggestions`), so opening the chat again
 * shows it without another call; once the chat has moved on, the stored
 * set is stale and the next ask writes a new one. The call runs beside the
 * chat, never in it: no message row, and its tokens go on the ledger under
 * purpose `suggestions`, which counts against nobody's limit.
 */

import type { LlmContentBlock, LlmToolDef, ResolvedLlm } from '@renkei/agent-llm';
import { recordLlmCall } from '@renkei/agents/runs';
import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import type { ContentCipher } from './content-crypto';
import type { StoredMessage } from './messages';

/** How many prompts a chat suggests at most, everywhere a composer shows them. */
export const MAX_SUGGESTIONS = 3;
/** A suggestion is a line in a chip, not a paragraph. */
export const SUGGESTION_MAX_CHARS = 120;
/** The conversation's tail the model reads. */
const TAIL_MESSAGES = 8;
const MESSAGE_CHARS = 2_000;

export const SUGGEST_PROMPTS_TOOL = 'suggest_prompts';

const SUGGEST_TOOL: LlmToolDef = {
  name: SUGGEST_PROMPTS_TOOL,
  description: 'Give the prompts to suggest to the person.',
  inputSchema: {
    type: 'object',
    properties: {
      prompts: {
        type: 'array',
        items: { type: 'string' },
        maxItems: MAX_SUGGESTIONS,
        description: 'Up to three short prompts, each one line, in the person’s own voice.',
      },
    },
    required: ['prompts'],
  },
};

const SYSTEM_PROMPT =
  'You suggest what the person might ask next in a conversation with an assistant. Read the end of the conversation ' +
  `and call the ${SUGGEST_PROMPTS_TOOL} tool once with up to ${MAX_SUGGESTIONS} prompts. Each is written as the ` +
  'person would type it to the assistant, follows from what was just said, differs from the others, and fits on one ' +
  `line of at most ${SUGGESTION_MAX_CHARS} characters. Write them in the language the person writes in. Suggest ` +
  'nothing the assistant has already answered. When nothing useful follows, give an empty list. Write nothing else.';

/** What the model gave, made fit to show: one line each, no repeats, at most three. */
export function cleanSuggestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const prompts: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const line = entry.replace(/\s+/g, ' ').trim();
    if (!line || line.length > SUGGESTION_MAX_CHARS) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    prompts.push(line);
    if (prompts.length === MAX_SUGGESTIONS) break;
  }
  return prompts;
}

function textOf(blocks: LlmContentBlock[]): string {
  return blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
}

/**
 * The message a set of suggestions follows: the chat's last, when it is a
 * reply that finished. Null while the person has the last word, a reply is
 * still being written or one ended badly: nothing is suggested then.
 */
export function suggestionAnchor(messages: readonly StoredMessage[]): StoredMessage | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.status !== 'complete') return null;
  return last;
}

/** The end of the conversation as the model reads it: who said what, oldest first. */
export function conversationTail(messages: readonly StoredMessage[]): string {
  return messages
    .filter((message) => message.kind === 'prompt' || message.kind === 'assistant')
    .map((message) => ({
      who: message.role === 'user' ? 'Person' : 'Assistant',
      text: textOf(message.blocks),
    }))
    .filter((line) => line.text.length > 0)
    .slice(-TAIL_MESSAGES)
    .map((line) => `${line.who}: ${line.text.slice(0, MESSAGE_CHARS)}`)
    .join('\n\n');
}

function storedPrompts(cipher: ContentCipher, sealed: string): string[] {
  try {
    const parsed: unknown = JSON.parse(cipher.open(sealed));
    return cleanSuggestions(parsed);
  } catch {
    // Sealed under a key this session cannot open: as good as none.
    return [];
  }
}

/**
 * The chat's suggestions for where it stands now: the stored set when it
 * follows the last reply, else a new one asked of `llm` (resolved only
 * then) and kept. Throws when the model fails; the caller says so in the
 * log and shows none.
 */
export async function chatSuggestions(input: {
  subject: string;
  chatId: string;
  messages: readonly StoredMessage[];
  cipher: ContentCipher;
  llm: () => Promise<ResolvedLlm | null>;
}): Promise<string[]> {
  const anchor = suggestionAnchor(input.messages);
  if (!anchor || input.cipher.unavailable) return [];
  const store = getDataStore();
  const stored = await store.chatThreads.getSuggestions(input.chatId);
  if (stored && stored.afterSeq === anchor.seq) return storedPrompts(input.cipher, stored.sealed);

  const tail = conversationTail(input.messages);
  if (!tail) return [];
  const llm = await input.llm();
  if (!llm) return [];
  const startedAt = Date.now();
  const completion = await llm.provider.complete({
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: tail }] }],
    tools: [SUGGEST_TOOL],
    toolChoice: { name: SUGGEST_PROMPTS_TOOL },
    maxTokens: llm.maxOutputTokens,
    ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
  });
  if (!completion.ok) throw new Error(completion.err.message ?? 'the model failed');
  const usage = completion.val.usage;
  await recordLlmCall({
    subject: input.subject,
    agentId: null,
    chatId: input.chatId,
    purpose: 'suggestions',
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
  const call = completion.val.content.find(
    (block) => block.type === 'tool_use' && block.name === SUGGEST_PROMPTS_TOOL
  );
  const prompts = cleanSuggestions(
    call?.type === 'tool_use' && isRecord(call.input) ? call.input.prompts : null
  );
  // An empty answer is kept too: the chat is not asked again until it moves on.
  const sealed = input.cipher.seal(JSON.stringify(prompts));
  if (sealed.ok) await store.chatThreads.saveSuggestions(input.chatId, anchor.seq, sealed.val);
  return prompts;
}
