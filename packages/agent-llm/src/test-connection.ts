/**
 * invariant: one real chat completion through the same adapters a run uses,
 * spoken directly from a draft (provider/model/baseUrl/apiKey), never from a
 * saved llm_model_configs row.
 *
 * why: listAvailableModels (models.ts) only proves the key can list models. A
 * wrong Azure deployment name, a model the account can't reach, or a base URL
 * that resolves but 404s the completions endpoint all still list fine and only
 * fail here, which is the class of mistake someone wants caught before saving,
 * not after an agent's first run.
 *
 * why: the request carries one harmless tool definition (TEST_TOOL) with
 * toolChoice 'auto', the same shape every real chat turn sends (the engine
 * always offers its active tool set). A config that only breaks once tools are
 * present would otherwise pass this test and fail in the first real chat. That
 * is how a gpt-6-astra-1 Azure deployment failed once: it rejects any request
 * carrying tool definitions unless reasoning_effort is explicitly "none", which
 * a toolless test call could never have caught. With 'auto' the trivial prompt
 * has no reason to trigger a call, so a normal provider still answers with the
 * same plain-text reply.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { LlmErrorKind, LlmToolDef } from './contract';
import { AnthropicProvider } from './anthropic';
import { OpenAiProvider } from './openai';
import { OpenAiResponsesProvider } from './openai-responses';

/** why: interactive: someone clicked a button and is watching a spinner. */
const REQUEST_TIMEOUT_MS = 20_000;
const TEST_PROMPT = 'Reply with only the single word: ok';
const MAX_TOKENS = 16;
/**
 * why: present so the test exercises the same tools-in-the-request shape a real
 * chat turn always sends (see the module doc).
 */
const TEST_TOOL: LlmToolDef = {
  name: 'test_tool',
  description: 'Unused — present only to verify the model accepts tool definitions.',
  inputSchema: { type: 'object', properties: {} },
};

export interface TestConnectionConfig {
  provider: string;
  apiKey: string;
  model: string;
  baseUrl?: string | null;
  /**
   * vendor: Azure surfaces version their routes with ?api-version=; null omits
   * it.
   */
  apiVersion?: string | null;
  /** invariant: OpenAI-dialect reasoning models' effort dial; null omits it. */
  reasoningEffort?: string | null;
  /**
   * invariant: 'responses' tests against the OpenAI Responses API adapter
   * instead of the chat-completions one; see resolve.ts's buildProvider().
   */
  apiSurface?: string | null;
}

export interface TestConnectionResult {
  model: string;
  /**
   * invariant: trimmed; empty when the model answered with something other than
   * text (still a successful call).
   */
  reply: string;
}

export type TestConnectionError = LlmErrorKind | 'unsupported_provider';

export async function testLlmConnection(
  config: TestConnectionConfig
): Promise<Result<TestConnectionResult, TestConnectionError>> {
  const shared = {
    apiKey: config.apiKey,
    model: config.model,
    baseUrl: config.baseUrl ?? null,
    apiVersion: config.apiVersion ?? null,
  };

  let provider: AnthropicProvider | OpenAiProvider | OpenAiResponsesProvider;
  switch (config.provider) {
    case 'anthropic':
      provider = new AnthropicProvider(shared);
      break;
    // why: the same rule as buildProvider() in resolve.ts: the OpenAI-spec
    // dialect covers OpenAI, Azure AI Foundry's v1 surface and self-hosted
    // gateways, and 'responses' picks the Responses API adapter instead.
    case 'openai':
      provider =
        config.apiSurface === 'responses'
          ? new OpenAiResponsesProvider({
              ...shared,
              reasoningEffort: config.reasoningEffort ?? null,
            })
          : new OpenAiProvider({ ...shared, reasoningEffort: config.reasoningEffort ?? null });
      break;
    // todo: 'gemini' slots in here alongside resolve.ts's buildProvider().
    default:
      return err('unsupported_provider' as const, {
        message: `No adapter for provider "${config.provider}"`,
      });
  }

  const result = await provider.complete({
    system: '',
    messages: [{ role: 'user', content: [{ type: 'text', text: TEST_PROMPT }] }],
    tools: [TEST_TOOL],
    toolChoice: 'auto',
    maxTokens: MAX_TOKENS,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  if (!result.ok) return result;

  const reply = result.val.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim();
  return ok({ model: config.model, reply });
}
