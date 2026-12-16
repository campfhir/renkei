/**
 * why: content blocks mirror Anthropic's Messages API shapes because they are
 * the most structured of the majors. OpenAI's flat `tool_calls` array and
 * Gemini's `functionCall` parts both map onto them losslessly, so each adapter
 * translates at its own edge and the engine never changes when a provider is
 * added.
 *
 * why: errors are a closed taxonomy, not exceptions, because the engine's
 * behaviour differs by kind: an `auth` failure aborts the run (retrying cannot
 * help), a `rate_limit` nacks the queue job for backoff, a `timeout` costs an
 * attempt.
 *
 * why: `stream()` is optional on the interface so the request/response doubles
 * the agent engine's tests use keep compiling; `streamOrComplete`
 * (stream-fallback.ts) covers its absence.
 */

import type { Result } from '@campfhir/safe-functions/types';

export type LlmContentBlock =
  | { type: 'text'; text: string }
  /**
   * invariant: `signature` is the provider's attestation of the block
   * (Anthropic issues one per thinking block). A thinking block must go back to
   * the same provider with its signature intact when a tool-use turn continues.
   * A block that has none (an interrupted stream, another provider's reasoning
   * summary) is dropped at the wire rather than rejected by the provider.
   */
  | { type: 'thinking'; thinking: string; signature?: string }
  /** vendor: thinking the provider withheld and returns only as an opaque blob. */
  | { type: 'redacted_thinking'; data: string }
  /**
   * invariant: `partialJson` is never sent by a provider. It is a consumer's
   * own record of the raw `input_json_delta` text of a block whose request
   * ended before its `block_stop` (a timeout, an error, a cancel); `input`
   * stays the `{}` placeholder then.
   *
   * why: a consumer that persists blocks mid-stream (the chat's turn-runner)
   * keeps the true partial arguments, instead of a blank object that looks like
   * the model called the tool with nothing.
   */
  | { type: 'tool_use'; id: string; name: string; input: unknown; partialJson?: string }
  | {
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
      /**
       * invariant: tools this result makes callable, by name. Derived when a
       * request is built (chat/tool-discovery.ts), never stored.
       *
       * vendor: the Anthropic adapter sends them as `tool_reference` blocks
       * beside the text, which surfaces tools declared up front with `deferred`
       * without touching the request's tool list (see LlmToolDef.deferred).
       */
      toolReferences?: string[];
      /**
       * invariant: MCP Apps (SEP-1865): the `ui://` widget resource this result
       * renders as, and its data payload, stamped on by the chat's turn runner
       * when the call's tool declared `_meta.ui.resourceUri`
       * (apps/web/lib/mcp-tools/widgets.ts). Neither field reaches the provider
       * request: every `toWire` in this package picks fixed fields off a
       * tool_result block. They live in the in-process message history and the
       * encrypted chat row alone, for the thread's own renderer.
       * `structuredContent` is opaque here; each widget template defines its
       * own shape.
       */
      uiResourceUri?: string;
      structuredContent?: unknown;
      /**
       * invariant: wall clock, permission waits excluded. A consumer's own
       * record, kept in the stored row for the thread and never sent to a
       * provider, like the two fields above.
       */
      durationMs?: number;
    }
  /**
   * invariant: a file the model should see, not read about. Bytes ride as
   * base64 in a typed block the provider decodes; the model never receives
   * base64 text.
   *
   * vendor: Anthropic renders documents natively. Adapters for providers
   * without an equivalent degrade to a placeholder, so the engine can attach
   * these without knowing which provider is behind the run.
   */
  | { type: 'document'; mediaType: string; dataBase64: string; title?: string }
  | { type: 'image'; mediaType: string; dataBase64: string };

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: LlmContentBlock[];
}

export interface LlmToolDef {
  name: string;
  description: string;
  /** invariant: a JSON Schema, as the provider expects it. */
  inputSchema: Record<string, unknown>;
  /**
   * invariant: declared in the request but not shown to the model until a tool
   * result references it (`toolReferences`). Only the Anthropic adapter honours
   * it; a caller sets it only for a model that does (ResolvedLlm.deferTools).
   *
   * why: a chat's tool list stays byte-identical while tools are discovered. A
   * thinking block is signed against the tool list it was produced under, and a
   * list that grew between turns fails the check on the models that enforce it.
   */
  deferred?: boolean;
}

export interface LlmRequest {
  system: string;
  messages: LlmMessage[];
  tools: LlmToolDef[];
  toolChoice?: 'auto' | 'any' | { name: string };
  maxTokens: number;
  temperature?: number;
  /**
   * invariant: wall-clock cap on the HTTP call, overriding the adapter's 120s
   * default.
   *
   * why: callers that can afford a long think raise it (the builder's
   * draft-from-description allows five minutes). The agents engine deliberately
   * stays on the default: a step's LLM call is bounded tighter than an
   * interactive drafting session.
   */
  timeoutMs?: number;
  /**
   * vendor: the budget is honoured where the model takes one (Anthropic's
   * `{type: 'enabled', budget_tokens}` on models through Sonnet 4.5 and Haiku
   * 4.5). The 4.6-and-later generations decide their own depth (`{type:
   * 'adaptive'}`) and ignore it. The OpenAI dialect has no per-request
   * equivalent (reasoning effort is a per-model-config setting there), so that
   * adapter ignores it altogether.
   */
  thinking?: { budgetTokens: number };
  /**
   * why: the markers on the stable prefix (tools, system) are the shared read
   * point every call in a run or chat hits. The marker on the last content
   * block of the last message gives an agentic loop incremental caching: each
   * turn reads the previous turn's prefix and writes only its own delta. Two
   * calls with a shared prefix already break even (a write costs 1.25×, a read
   * 0.1×).
   *
   * vendor: Anthropic needs the explicit `cache_control` markers. Other
   * providers cache prefixes implicitly or not at all and ignore the flag.
   */
  promptCache?: boolean;
}

export interface LlmUsage {
  /**
   * invariant: every prompt token the model read this call, cache-served or
   * not: the number every usage view means by "input".
   *
   * vendor: the OpenAI dialect's prompt_tokens already is it. Anthropic reports
   * the uncached remainder, and the adapter folds the cache portions back in.
   */
  inputTokens: number;
  outputTokens: number;
  /** invariant: a portion of inputTokens, billed at a discount. */
  cacheReadInputTokens?: number;
  /** invariant: a portion of inputTokens, billed at a premium. */
  cacheWriteInputTokens?: number;
}

export interface LlmResponse {
  content: LlmContentBlock[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
  usage: LlmUsage;
}

export type LlmErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'invalid_request'
  /**
   * invariant: the prompt did not fit the model's context window; compacting
   * the history and retrying can fix it.
   */
  | 'context_length'
  | 'overloaded'
  | 'provider_error'
  | 'timeout'
  | 'network'
  /** invariant: the caller's own AbortSignal fired: a cancel, not a fault. */
  | 'aborted';

/**
 * invariant: blocks are addressed by the provider's own content index.
 * `block_start` carries the block's skeleton (an empty text, an empty thinking,
 * a tool_use with `{}` input whose JSON arrives in `input_json_delta` pieces)
 * and `block_stop` closes it; a consumer that only wants finished blocks can
 * ignore everything between the two.
 *
 * vendor: Anthropic emits blocks strictly in order, but the OpenAI dialect can
 * interleave text and tool_calls deltas. The index is what lands each delta on
 * the right block.
 */
export type LlmStreamEvent =
  | { type: 'message_start'; usage?: Partial<LlmUsage> }
  | { type: 'block_start'; index: number; block: LlmContentBlock }
  | { type: 'text_delta'; index: number; text: string }
  | { type: 'thinking_delta'; index: number; thinking: string }
  | { type: 'signature_delta'; index: number; signature: string }
  | { type: 'input_json_delta'; index: number; partialJson: string }
  | { type: 'block_stop'; index: number }
  | { type: 'message_end'; stopReason: LlmResponse['stopReason']; usage: LlmUsage };

export interface LlmStreamOptions {
  onEvent: (event: LlmStreamEvent) => void;
  /** invariant: cancelling makes the result `err('aborted')`. */
  signal?: AbortSignal;
}

export interface LlmProvider {
  complete(request: LlmRequest): Promise<Result<LlmResponse, LlmErrorKind>>;
  /**
   * invariant: resolves with the assembled response after the last event,
   * identical to what `complete` would have returned, or with the error kind.
   * On a mid-stream failure the events already delivered stand and the caller
   * decides what to keep.
   */
  stream?(
    request: LlmRequest,
    options: LlmStreamOptions
  ): Promise<Result<LlmResponse, LlmErrorKind>>;
}

/**
 * why: the status alone lies in a case that matters. A gateway in front of the
 * model (Azure, a corporate proxy, a load balancer) answers a rejected upstream
 * credential with 503, and 503 otherwise means "transient, retry me". Retrying
 * is exactly wrong for a dead API key: it can never come true, and meanwhile
 * every triggering event burns a run whose error blames the agent's step
 * instead of the org's model settings.
 *
 * invariant: deliberately narrow: phrases that only appear when a credential is
 * being refused. A body merely containing the word "key" (a JSON parse
 * complaint, a schema error naming a field) must not match. Taking a transient
 * fault for auth would abort runs that should have been retried, which is the
 * same bug pointing the other way.
 */
const CREDENTIAL_FAILURE_PHRASES = [
  'credential validation failed',
  'invalid api key',
  'invalid_api_key',
  'incorrect api key',
  'authentication_error',
  'authentication failed',
  'unauthorized',
  'permission_error',
];

/**
 * vendor: providers answer a prompt larger than the context window as an
 * ordinary 400, so only the body tells it apart from a malformed request, and
 * only this kind is worth a compaction and a retry. The phrases are the ones
 * the providers actually use: Anthropic's "prompt is too long: N tokens > M
 * maximum", OpenAI's `context_length_exceeded` / "maximum context length",
 * Azure's "exceeds the context window".
 */
const CONTEXT_OVERFLOW_PHRASES = [
  'prompt is too long',
  'context_length_exceeded',
  'maximum context length',
  'exceeds the context window',
  'exceed the context window',
  'input is too long',
  'input exceeds the context',
  'context length exceeded',
];

export function looksLikeContextOverflow(body: string): boolean {
  if (!body) return false;
  const haystack = body.toLowerCase();
  return CONTEXT_OVERFLOW_PHRASES.some((phrase) => haystack.includes(phrase));
}

export function looksLikeCredentialFailure(body: string): boolean {
  if (!body) return false;
  const haystack = body.toLowerCase();
  return CREDENTIAL_FAILURE_PHRASES.some((phrase) => haystack.includes(phrase));
}

/**
 * vendor: Azure's gateway fails a request carrying both credential headers,
 * where every other host tolerates it. Every OpenAI-compatible adapter and
 * models-listing helper special-cases Azure for that, so the hostname sniff is
 * shared rather than copied.
 *
 * invariant: a base URL that fails to parse is not Azure, same as an empty one.
 */
export function isAzureHost(baseUrl: string): boolean {
  try {
    // vendor: `*.azure.com`, and the Foundry-era `*.cognitive.microsoft.com`
    // gateway.
    return /\.(azure\.com|cognitive\.microsoft\.com)$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * why: shared by both adapters so "the user clicked Stop" is never reported as
 * a timeout.
 */
export function transportErrorKind(error: unknown, signal?: AbortSignal): LlmErrorKind {
  if (signal?.aborted) return 'aborted';
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'IdleTimeoutError') return 'timeout';
    if (error.name === 'AbortError') return 'aborted';
  }
  return 'network';
}

/**
 * why: a real failure can be diagnosed from what actually went out on the wire
 * (URL with its query parameters, e.g. an Azure `?api-version=`, headers and
 * body) instead of a guess. This package's own adapters were built by reasoning
 * about documentation and asking an operator to run curl by hand, because no
 * request was ever captured anywhere. Headers and the URL matter as much as the
 * body: a wrong base URL, a missing api-version, or a header the gateway didn't
 * like are failures the body alone can't show.
 *
 * security: `headers` carries the real `authorization`/`api-key` value
 * (CREDENTIAL_HEADER_NAMES names which keys). A caller must run each header
 * through maskCredentialHeaders() (or equivalent) before logging, so the
 * credential is masked while the fact that it was sent stays visible. `request`
 * (the body) and the rest of `headers` are ordinary prompt/tool content, not
 * secrets: log them as plain text, not secure(), and don't clip them, since the
 * logging pipeline already handles an oversized value. Never surface any of
 * this on an admin-facing UI verbatim.
 */
export interface WireRequestCause {
  summary: string;
  url: string;
  headers: Record<string, string>;
  request: Record<string, unknown>;
}

/**
 * security: header names that carry a credential: the one thing in a
 * WireRequestCause a logging call site must mask (e.g. with secure()) rather
 * than write as plain text.
 *
 * invariant: lowercase; compare case-insensitively.
 */
export const CREDENTIAL_HEADER_NAMES = new Set(['authorization', 'api-key', 'x-api-key']);

/**
 * why: takes the masking function as a parameter, rather than calling
 * `secure()` itself, so this package stays free of a dependency on the logging
 * library.
 */
export function maskCredentialHeaders(
  headers: Record<string, string>,
  mask: (value: string) => unknown
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = CREDENTIAL_HEADER_NAMES.has(key.toLowerCase()) ? mask(value) : value;
  }
  return out;
}

export function wireRequestCauseOf(cause: unknown): WireRequestCause | null {
  if (typeof cause !== 'object' || cause === null) return null;
  const row: { summary?: unknown; url?: unknown; headers?: unknown; request?: unknown } = cause;
  if (typeof row.summary !== 'string') return null;
  if (typeof row.url !== 'string') return null;
  if (typeof row.headers !== 'object' || row.headers === null) return null;
  if (typeof row.request !== 'object' || row.request === null) return null;
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(row.headers)) {
    if (typeof value === 'string') headers[key] = value;
  }
  return { summary: row.summary, url: row.url, headers, request: { ...row.request } };
}
