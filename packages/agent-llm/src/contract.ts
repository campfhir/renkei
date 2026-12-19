/**
 * The provider-agnostic chat contract the agent engine and the chat run
 * against.
 *
 * Content blocks mirror Anthropic's Messages API shapes because they are
 * the most structured of the majors — OpenAI's flat `tool_calls` array and
 * Gemini's `functionCall` parts both map onto them losslessly, so each
 * adapter translates at its own edge and the engine never changes when a
 * provider is added.
 *
 * Errors are a closed taxonomy, not exceptions: the engine's behavior
 * differs by kind (an `auth` failure aborts the run — retrying cannot
 * help; a `rate_limit` nacks the queue job for backoff; a `timeout` costs
 * an attempt), so the kind IS the interface.
 *
 * Streaming is the second verb on the same contract. `stream()` delivers
 * the response as typed events while it is being generated and STILL
 * resolves with the assembled `LlmResponse`, so a consumer that wants to
 * show tokens as they arrive and a consumer that only wants the answer
 * read the same shape at the end. It is optional on the interface so the
 * request/response doubles the agent engine's tests use keep compiling;
 * `streamOrComplete` (stream-fallback.ts) papers over its absence.
 */

import type { Result } from '@campfhir/safe-functions/types';
import type { TokenBreakdown } from './usage-breakdown';

export type LlmContentBlock =
  | { type: 'text'; text: string }
  /**
   * The model's extended thinking. `signature` is the provider's
   * attestation of the block (Anthropic issues one per thinking block);
   * a thinking block must be sent back to the SAME provider with its
   * signature intact when a tool-use turn continues, and a block that has
   * none (an interrupted stream, another provider's reasoning summary) is
   * dropped at the wire rather than rejected by the provider.
   */
  | { type: 'thinking'; thinking: string; signature?: string }
  /** Thinking the provider withheld and returns only as an opaque blob. */
  | { type: 'redacted_thinking'; data: string }
  /**
   * `partialJson` is never sent by a provider — it is a consumer's own
   * record of the raw `input_json_delta` text a block was still
   * streaming when its request ended without ever reaching this block's
   * `block_stop` (a timeout, an error, a cancel). `input` stays the `{}`
   * placeholder in that case; a consumer that persists blocks mid-stream
   * (the chat's turn-runner) carries this along so a record of an
   * unfinished call keeps the true partial arguments instead of a blank
   * object that looks like the model called the tool with nothing.
   */
  | { type: 'tool_use'; id: string; name: string; input: unknown; partialJson?: string }
  | {
      type: 'tool_result';
      toolUseId: string;
      content: string;
      isError?: boolean;
      /**
       * Tools this result makes callable, by name: the Anthropic adapter
       * sends them as `tool_reference` blocks beside the text, which
       * surfaces tools declared up front with `deferred` without touching
       * the request's tool list (see LlmToolDef.deferred). Derived when a
       * request is built (chat/tool-discovery.ts), never stored.
       */
      toolReferences?: string[];
      /**
       * MCP Apps (SEP-1865): the `ui://` widget resource this result
       * renders as, and its data payload — stamped on by the chat's turn
       * runner when the call's tool declared `_meta.ui.resourceUri` (see
       * apps/web/lib/mcp-tools/widgets.ts). Neither field reaches the
       * actual provider request: every `toWire` in this package picks
       * fixed fields off a tool_result block, so these ride along in the
       * in-process message history and the encrypted chat row alone,
       * for the thread's own renderer to key off. `structuredContent` is
       * opaque here — each widget template defines its own shape.
       */
      uiResourceUri?: string;
      structuredContent?: unknown;
      /**
       * A consumer's own record of how long the call took, wall clock,
       * permission waits excluded — kept in the stored row for the thread
       * and never sent to a provider, like the two fields above.
       */
      durationMs?: number;
    }
  /**
   * A file the model should SEE, not read about — a PDF page-rendered by
   * the provider (document) or a picture (image). Bytes ride as base64 in
   * a typed block the provider decodes; the model never receives base64
   * text. Anthropic renders documents natively; adapters for providers
   * without an equivalent degrade to a placeholder, so the engine can
   * attach these without knowing which provider is behind the run.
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
  /** JSON Schema for the tool's input, as the provider expects it. */
  inputSchema: Record<string, unknown>;
  /**
   * Declared in the request but not shown to the model until a tool result
   * references it (`toolReferences`). Lets a chat's tool list stay byte-
   * identical while tools are discovered — a thinking block is signed
   * against the tool list it was produced under, and a list that grew
   * between turns fails the check on the models that enforce it. Only the
   * Anthropic adapter honours it; a caller sets it only for a model that
   * does (ResolvedLlm.deferTools).
   */
  deferred?: boolean;
}

export interface LlmRequest {
  system: string;
  /**
   * The part of the system prompt that changes between calls of one
   * conversation (the hour, a file list, memory), sent after `system`.
   * Kept apart so `system` stays a stable prefix: with `promptCache` the
   * Anthropic adapter marks `system` alone, and a change here re-reads the
   * tools and `system` from the cache rather than writing them again. The
   * OpenAI dialects cache by prefix on their own and gain the same.
   */
  systemTail?: string;
  messages: LlmMessage[];
  tools: LlmToolDef[];
  /**
   * 'none' keeps the tools declared but lets the model only answer: a
   * last call that must be a report sends the same list it always did,
   * since a thinking block is signed against the tool list it was made
   * under, and a call with the list taken away fails that check.
   */
  toolChoice?: 'auto' | 'any' | 'none' | { name: string };
  maxTokens: number;
  temperature?: number;
  /**
   * Per-request wall-clock cap on the HTTP call, overriding the adapter's
   * 120s default. Callers that can afford a long think (the builder's
   * draft-from-description allows five minutes) raise it; the agents
   * engine deliberately stays on the default — a step's LLM call is
   * bounded tighter than an interactive drafting session.
   */
  timeoutMs?: number;
  /**
   * Ask for extended thinking, with its text returned so it can be shown.
   * The budget is honored where the model takes one (Anthropic's
   * `{type: 'enabled', budget_tokens}` on models through Sonnet 4.5 and
   * Haiku 4.5); the 4.6-and-later generations decide their own depth
   * (`{type: 'adaptive'}`) and ignore it. The OpenAI dialect has no
   * per-request equivalent — reasoning effort is a per-model-config
   * setting there — so that adapter ignores it altogether.
   */
  thinking?: { budgetTokens: number };
  /**
   * Mark the stable prefix (tools, system) and the last content block of
   * the last message as cache breakpoints. The prefix markers are the
   * shared read point every call in a run or chat hits; the moving message
   * marker gives an agentic loop incremental caching — each turn reads the
   * previous turn's prefix and writes only its own delta. Anthropic needs
   * the explicit `cache_control` markers; other providers cache prefixes
   * implicitly or not at all and ignore the flag. Two calls with a shared
   * prefix already break even (a write costs 1.25×, a read 0.1×).
   */
  promptCache?: boolean;
}

export interface LlmUsage {
  /**
   * Every prompt token the model read this call, cache-served or not — the
   * number every usage view means by "input". Each adapter normalizes to
   * this: the OpenAI dialect's prompt_tokens already is it; Anthropic
   * reports the uncached remainder and the adapter folds the cache
   * portions back in.
   */
  inputTokens: number;
  outputTokens: number;
  /** The portion of inputTokens served from the provider's cache (billed at a discount). */
  cacheReadInputTokens?: number;
  /** The portion of inputTokens written to the cache this call (billed at a premium). */
  cacheWriteInputTokens?: number;
  /**
   * The portion of outputTokens the model spent thinking, where the
   * provider counts it apart (the OpenAI dialects do; Anthropic bills
   * thinking inside its output count and says no more).
   */
  reasoningOutputTokens?: number;
  /**
   * What the tokens were spent on (usage-breakdown.ts). Never set by an
   * adapter: the caller that built the request works it out and carries it
   * here to the ledger and to whoever shows the call.
   */
  breakdown?: TokenBreakdown;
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
  /** The prompt did not fit the model's context window — compacting the history and retrying can fix it. */
  | 'context_length'
  | 'overloaded'
  | 'provider_error'
  | 'timeout'
  | 'network'
  /** The caller's own AbortSignal fired — a cancel, not a fault. */
  | 'aborted';

/**
 * What a streaming call reports as it goes. Blocks are addressed by the
 * provider's own content index so deltas for a text block and a tool call
 * that interleave (Anthropic emits blocks strictly in order; the OpenAI
 * dialect can interleave text and tool_calls deltas) land on the right
 * block. `block_start` carries the block's skeleton — an empty text, an
 * empty thinking, a tool_use with `{}` input whose JSON arrives in
 * `input_json_delta` pieces — and `block_stop` closes it; a consumer that
 * only wants finished blocks can ignore everything between the two.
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
  /** Cancels the call; the result is then `err('aborted')`. */
  signal?: AbortSignal;
}

export interface LlmProvider {
  complete(request: LlmRequest): Promise<Result<LlmResponse, LlmErrorKind>>;
  /**
   * Stream the same call. Resolves with the assembled response after the
   * last event — identical to what `complete` would have returned — or
   * with the error kind; on a mid-stream failure the events already
   * delivered stand and the caller decides what to keep.
   */
  stream?(
    request: LlmRequest,
    options: LlmStreamOptions
  ): Promise<Result<LlmResponse, LlmErrorKind>>;
}

/**
 * Whether an error body is a provider saying "your credential is no good",
 * whatever status it chose to say it with.
 *
 * This exists because the status alone lies in a case that matters: a
 * gateway sitting in front of the model (Azure, a corporate proxy, a load
 * balancer) answers a rejected upstream credential with 503, and 503
 * otherwise means "transient, retry me". Retrying is exactly wrong for a
 * dead API key — it can never come true, and meanwhile every triggering
 * event burns a run whose error blames the agent's step instead of the
 * org's model settings.
 *
 * Deliberately narrow: phrases that only appear when a credential is being
 * refused. A body merely containing the word "key" (a JSON parse complaint,
 * a schema error naming a field) must NOT land here — misclassifying a
 * transient fault as auth would abort runs that should have been retried,
 * which is the same bug pointing the other way.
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
 * Whether an error body is a provider saying the prompt is larger than the
 * model's context window. Providers answer it as an ordinary 400, so only
 * the body tells it apart from a malformed request — and only this kind is
 * worth a compaction and a retry. Phrases are the ones the providers
 * actually use: Anthropic's "prompt is too long: N tokens > M maximum",
 * OpenAI's `context_length_exceeded` / "maximum context length", Azure's
 * "exceeds the context window".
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
 * Whether a base URL's host is an Azure endpoint (`*.azure.com`) — every
 * OpenAI-compatible adapter and models-listing helper special-cases these
 * (Azure's gateway fails a request carrying both credential headers, where
 * every other host tolerates it), so the hostname sniff is shared rather
 * than copied at each call site. A base URL that fails to parse is simply
 * not Azure, same as an empty one.
 */
export function isAzureHost(baseUrl: string): boolean {
  try {
    // `*.azure.com`, and the Foundry-era `*.cognitive.microsoft.com` gateway.
    return /\.(azure\.com|cognitive\.microsoft\.com)$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * The error kind for a thrown fetch/read failure: the caller's own cancel,
 * a deadline, or the network. Shared by both adapters so "the user clicked
 * Stop" is never reported as a timeout.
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
 * What every adapter attaches as a request-level failure's `err().cause`:
 * the whole outgoing request — URL (query parameters included, e.g. an
 * Azure `?api-version=`), headers, and body — alongside a safe-to-display
 * summary (see wire-summary.ts) of the body. This exists so a real
 * failure — the whole reason someone is looking — can be diagnosed from
 * what actually went out on the wire instead of a guess: this package's
 * own adapters were built by reasoning about documentation and asking an
 * operator to run curl by hand, exactly because no request was ever
 * captured anywhere. Headers and the URL matter as much as the body here:
 * a wrong base URL, a missing api-version, or a header the gateway
 * didn't like are exactly the class of failure the body alone can't show.
 *
 * The one thing here worth encrypting at rest is a credential: `headers`
 * carries the real `authorization`/`api-key` value (CREDENTIAL_HEADER_NAMES
 * names which keys), because those ARE the picture a caller needs — but
 * that caller must run each header through maskCredentialHeaders() (or
 * equivalent) before logging, so the credential itself is masked while
 * the fact that it was sent, and everything else about the request,
 * stays plain text. `request` (the body) and the rest of `headers` are
 * ordinary prompt/tool content, not secrets — log them as plain text, not
 * secure(), and don't clip them: the logging pipeline already handles an
 * oversized value. Still never surface any of this on an admin-facing UI
 * verbatim.
 */
export interface WireRequestCause {
  summary: string;
  url: string;
  headers: Record<string, string>;
  request: Record<string, unknown>;
}

/** Header names that carry a credential — the one thing in a
 *  WireRequestCause a logging call site must mask (e.g. with secure())
 *  rather than write as plain text. Lowercase; compare case-insensitively. */
export const CREDENTIAL_HEADER_NAMES = new Set(['authorization', 'api-key', 'x-api-key']);

/**
 * Every header from a WireRequestCause, with credential-bearing values run
 * through `mask` instead of left as plain text. Takes the masking function
 * as a parameter (rather than calling `secure()` itself) so this package
 * stays free of a dependency on the logging library — the caller passes
 * its own `secure()`.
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

/** Narrows an `Err.cause` down to a `WireRequestCause`, for a logging call
 *  site that does not otherwise know what an adapter put there. */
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

/** The whole system prompt of a request, as a dialect with one system slot sends it. */
export function systemTextOf(request: Pick<LlmRequest, 'system' | 'systemTail'>): string {
  return request.systemTail ? `${request.system}\n\n${request.systemTail}` : request.system;
}
