/**
 * The Anthropic Messages API adapter — plain fetch, structurally a sibling
 * of OpenAiCompatibleEmbeddings (no SDK: the repo holds provider HTTP at
 * arm's length so a dependency's agenda never becomes the platform's).
 *
 * The contract's blocks are already Anthropic-shaped, so translation here
 * is a rename pass (toolUseId → tool_use_id), not a restructuring. The
 * streaming path parses the Messages API's own SSE event vocabulary
 * (message_start, content_block_start/delta/stop, message_delta,
 * message_stop, ping, error) into the contract's events one-to-one.
 */

import { systemTextOf } from './contract';
import { ok, err } from '@campfhir/safe-functions/helpers';
import { summarizeWireRequest } from './wire-summary';
import {
  isAzureHost,
  looksLikeContextOverflow,
  looksLikeCredentialFailure,
  transportErrorKind,
} from './contract';
import { readSseEvents } from './sse-reader';
import { createAccumulator } from './stream-accumulator';
import type { Result } from '@campfhir/safe-functions/types';
import type {
  LlmContentBlock,
  LlmErrorKind,
  LlmProvider,
  LlmRequest,
  LlmResponse,
  LlmStreamEvent,
  LlmStreamOptions,
  LlmUsage,
} from './contract';

const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';
const REQUEST_TIMEOUT_MS = 120_000;
/** A streamed answer can legitimately run for minutes; the idle guard is
 *  what catches a stall, not this. */
const STREAM_TIMEOUT_MS = 300_000;
const STREAM_IDLE_MS = 90_000;
/** Anthropic's floor for budget_tokens, and the headroom max_tokens must
 *  keep above it so the answer itself has room. */
const MIN_THINKING_BUDGET = 1_024;

export interface AnthropicConfig {
  apiKey: string;
  model: string;
  baseUrl?: string | null;
  /** Azure surfaces version routes with ?api-version=; null = omit. */
  apiVersion?: string | null;
  /**
   * `output_config.effort` (low/medium/high/xhigh/max) on the adaptive
   * generations, where it is the only dial on how much the model thinks
   * and how many tool rounds it takes — a budget is rejected there, and
   * omitting `thinking` no longer turns thinking off on Opus 5 / Sonnet 5
   * / Fable. Passed through verbatim like the OpenAI dialects' effort; null
   * = the provider's default (high). Not sent on the budget generation,
   * where Sonnet 4.5 / Haiku 4.5 reject it.
   */
  reasoningEffort?: string | null;
}

function toWire(block: LlmContentBlock): Record<string, unknown> | null {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    // A thinking block goes back exactly as it came, signature included —
    // the API verifies it. One without a signature (a stream cut before
    // signature_delta, a reasoning summary from another provider) would be
    // rejected outright, so it is dropped here rather than failing the
    // whole request.
    case 'thinking':
      return block.signature
        ? { type: 'thinking', thinking: block.thinking, signature: block.signature }
        : null;
    case 'redacted_thinking':
      return { type: 'redacted_thinking', data: block.data };
    case 'tool_use':
      return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: block.toolUseId,
        // A result that surfaces deferred tools is `tool_reference` blocks
        // alone, which the API expands into the tools' schemas in place; it
        // refuses them beside text ("Tool definitions ... cannot be mixed
        // with other content").
        content: block.toolReferences?.length
          ? block.toolReferences.map((name) => ({ type: 'tool_reference', tool_name: name }))
          : block.content,
        ...(block.isError ? { is_error: true } : {}),
      };
    // The platform page-renders documents (image + text layer per page), so
    // the model reasons over layout, tables and figures — the whole reason
    // these exist instead of base64-in-text.
    case 'document':
      return {
        type: 'document',
        source: { type: 'base64', media_type: block.mediaType, data: block.dataBase64 },
        ...(block.title ? { title: block.title } : {}),
      };
    case 'image':
      return {
        type: 'image',
        source: { type: 'base64', media_type: block.mediaType, data: block.dataBase64 },
      };
  }
}

function fromWire(value: unknown): LlmContentBlock | null {
  if (typeof value !== 'object' || value === null) return null;
  const block: {
    type?: unknown;
    text?: unknown;
    id?: unknown;
    name?: unknown;
    input?: unknown;
    thinking?: unknown;
    signature?: unknown;
    data?: unknown;
  } = value;
  if (block.type === 'text' && typeof block.text === 'string') {
    return { type: 'text', text: block.text };
  }
  if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
    return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
  }
  if (block.type === 'thinking' && typeof block.thinking === 'string') {
    return {
      type: 'thinking',
      thinking: block.thinking,
      ...(typeof block.signature === 'string' ? { signature: block.signature } : {}),
    };
  }
  if (block.type === 'redacted_thinking' && typeof block.data === 'string') {
    return { type: 'redacted_thinking', data: block.data };
  }
  // Other block types the engine has no use for: dropped, not fatal.
  return null;
}

function toolChoiceOf(
  request: LlmRequest,
  generation: AnthropicGeneration
): Record<string, unknown> | undefined {
  if (request.toolChoice === undefined || request.tools.length === 0) return undefined;
  if (request.toolChoice === 'none') return { type: 'none' };
  if (request.toolChoice === 'auto' || !generation.forcedTool) return { type: 'auto' };
  if (request.toolChoice === 'any') return { type: 'any' };
  return { type: 'tool', name: request.toolChoice.name };
}

/**
 * What a model that cannot be made to call a tool is told instead, as the
 * last words of the last message. Not in the system prompt: a thinking
 * block is signed against that, and changing it for one call fails the
 * check on the blocks already in the conversation.
 */
function forcedToolNote(request: LlmRequest, generation: AnthropicGeneration): string | null {
  if (generation.forcedTool || typeof request.toolChoice !== 'object') return null;
  return `Answer by calling the ${request.toolChoice.name} tool, once. Do not answer in text.`;
}

/**
 * What the Messages API accepts changed across model generations, and a
 * request shaped for the wrong one is a 400 with no partial answer:
 *
 *  - Up to Sonnet 4.5 / Haiku 4.5 (`budget`): thinking is
 *    `{type: 'enabled', budget_tokens}`, and sampling knobs are allowed.
 *  - Opus 4.6 / Sonnet 4.6 (`adaptive`): `{type: 'adaptive'}` — the model
 *    decides how much to think; a budget is deprecated. Sampling knobs are
 *    still allowed, and the thinking text comes back summarized.
 *  - Opus 4.7 and later — Opus 5, Sonnet 5, the Fable/Mythos line
 *    (`adaptive`, `display` required, no sampling): budget_tokens and
 *    temperature are REJECTED, and the thinking text is omitted (empty
 *    blocks) unless `display: 'summarized'` asks for it.
 *  - Opus 5.5, Sonnet 5.5, Fable 5.1, Mythos 5.1 and later (no
 *    `forcedTool`): as above, and a tool_choice of `any` or a named tool
 *    is REJECTED. They get `auto`, and a named tool is asked for in words.
 *
 * The generation is read from the model id; a vendor prefix or a date
 * suffix around it (`anthropic.claude-sonnet-5`,
 * `claude-sonnet-4-20250514`, `claude-opus-4-5@20251101`) is tolerated.
 * An id that names no known family (a custom gateway deployment name)
 * gets the oldest shape, which is what every id got before this existed.
 */
export interface AnthropicGeneration {
  thinking: 'budget' | 'adaptive';
  /** `thinking.display` exists and defaults to omitting the text. */
  thinkingDisplay: boolean;
  /** temperature / top_p / top_k are accepted. */
  sampling: boolean;
  /** tool_choice may be `any` or a named tool. */
  forcedTool: boolean;
}

const LEGACY_GENERATION: AnthropicGeneration = {
  thinking: 'budget',
  thinkingDisplay: false,
  sampling: true,
  forcedTool: true,
};

export function anthropicGeneration(model: string): AnthropicGeneration {
  // The minor is a single digit so a date suffix (`-4-20250514`) is not
  // mistaken for one.
  const match = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d)(?!\d))?/i.exec(model);
  if (!match) return LEGACY_GENERATION;
  const family = match[1].toLowerCase();
  const major = Number(match[2]);
  const minor = match[3] === undefined ? 0 : Number(match[3]);
  if (family === 'fable' || family === 'mythos' || major >= 5) {
    return {
      thinking: 'adaptive',
      thinkingDisplay: true,
      sampling: false,
      forcedTool: takesForcedTool(family, major, minor),
    };
  }
  if (major === 4 && minor >= 7) {
    return { thinking: 'adaptive', thinkingDisplay: true, sampling: false, forcedTool: true };
  }
  if (major === 4 && minor === 6) {
    return { thinking: 'adaptive', thinkingDisplay: false, sampling: true, forcedTool: true };
  }
  return LEGACY_GENERATION;
}

/** Of the models from 5 on: which still take a forced tool_choice. Every Haiku so far does. */
function takesForcedTool(family: string, major: number, minor: number): boolean {
  if (family === 'haiku') return true;
  const lastMinor = family === 'fable' || family === 'mythos' ? 0 : 4;
  return major < 5 || (major === 5 && minor <= lastMinor);
}

/**
 * Whether a model id names a model that takes `defer_loading` tools and
 * `tool_reference` results (the tool search feature): the Fable and Mythos
 * lines, Opus and Sonnet 4.5 and later, Haiku 4.5 and later. Opus 4.1 and
 * earlier, and ids that name no known family, do not — a custom gateway
 * deployment name has to be switched on explicitly (settings.toolSearch).
 */
export function anthropicSupportsToolSearch(model: string): boolean {
  const match = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d)(?!\d))?/i.exec(model);
  if (!match) return false;
  const family = match[1].toLowerCase();
  if (family === 'fable' || family === 'mythos') return true;
  const major = Number(match[2]);
  const minor = match[3] === undefined ? 0 : Number(match[3]);
  return major >= 5 || (major === 4 && minor >= 5);
}

/**
 * Whether this model's chats declare discoverable tools up front, deferred.
 * `settings.toolSearch` says it outright ('on' / 'off') — a Foundry
 * deployment can carry any name, so the model id proves nothing there.
 * Left unset, it follows the model id, and only for Anthropic's own API and
 * Azure: another gateway in front of Claude may not pass `defer_loading`
 * through, and keeps today's behaviour until an admin turns it on.
 */
export function deferToolsOf(row: {
  provider: string;
  model: string;
  base_url: string | null;
  settings: unknown;
}): boolean {
  if (row.provider !== 'anthropic') return false;
  const settings: { toolSearch?: unknown } =
    typeof row.settings === 'object' && row.settings !== null && !Array.isArray(row.settings)
      ? row.settings
      : {};
  if (settings.toolSearch === 'on') return true;
  if (settings.toolSearch === 'off') return false;
  if (row.base_url && !isAzureHost(row.base_url)) return false;
  return anthropicSupportsToolSearch(row.model);
}

/**
 * The thinking parameter, or nothing when the request cannot carry one:
 * thinking only allows an `auto` tool_choice, so a forced tool call (the
 * engine's finish_step) thinks in the open, as before. On the budget
 * generation the API also requires budget_tokens ≥ 1024 and < max_tokens,
 * so a max_tokens too small to hold both the thinking and an answer goes
 * without. On the adaptive generations the budget is not sent at all;
 * where the API would otherwise omit the text, `display: 'summarized'`
 * asks for the summary the chat shows.
 */
function thinkingOf(
  request: LlmRequest,
  generation: AnthropicGeneration
): Record<string, unknown> | undefined {
  if (!request.thinking) return undefined;
  // Thinking runs beside tool_choice auto or none; a forced tool turns it off.
  if (
    generation.forcedTool &&
    request.toolChoice !== undefined &&
    request.toolChoice !== 'auto' &&
    request.toolChoice !== 'none'
  )
    return undefined;
  if (generation.thinking === 'adaptive') {
    return {
      type: 'adaptive',
      ...(generation.thinkingDisplay ? { display: 'summarized' } : {}),
    };
  }
  const ceiling = request.maxTokens - MIN_THINKING_BUDGET;
  if (ceiling < MIN_THINKING_BUDGET) return undefined;
  const budget = Math.floor(Math.min(Math.max(request.thinking.budgetTokens, 0), ceiling));
  if (budget < MIN_THINKING_BUDGET) return undefined;
  return { type: 'enabled', budget_tokens: budget };
}

function usageOf(value: unknown): Partial<LlmUsage> {
  const usage: {
    input_tokens?: unknown;
    output_tokens?: unknown;
    cache_read_input_tokens?: unknown;
    cache_creation_input_tokens?: unknown;
  } = typeof value === 'object' && value !== null ? value : {};
  const out: Partial<LlmUsage> = {};
  const cacheRead =
    typeof usage.cache_read_input_tokens === 'number' ? usage.cache_read_input_tokens : undefined;
  const cacheWrite =
    typeof usage.cache_creation_input_tokens === 'number'
      ? usage.cache_creation_input_tokens
      : undefined;
  // Anthropic's input_tokens is the UNCACHED remainder only; the contract's
  // inputTokens is every prompt token the model read (what the OpenAI
  // dialect already reports), so the cached portions are folded back in
  // here, at the one place both complete() and stream() parse usage.
  if (typeof usage.input_tokens === 'number') {
    out.inputTokens = usage.input_tokens + (cacheRead ?? 0) + (cacheWrite ?? 0);
  }
  if (typeof usage.output_tokens === 'number') out.outputTokens = usage.output_tokens;
  if (cacheRead !== undefined) out.cacheReadInputTokens = cacheRead;
  if (cacheWrite !== undefined) out.cacheWriteInputTokens = cacheWrite;
  return out;
}

/** Block types Anthropic accepts a cache_control marker on. */
const CACHEABLE_WIRE_TYPES = new Set(['text', 'tool_use', 'tool_result', 'document', 'image']);

/**
 * The moving breakpoint: a marker on the last cacheable block of the last
 * message. The system/tools markers are the guaranteed read point every
 * call in a run or chat shares; this one makes an agentic loop cache
 * incrementally — each turn reads the previous turn's whole prefix and
 * writes only its own delta. Thinking blocks cannot carry a marker, so the
 * nearest cacheable block before them takes it.
 */
function markLastBlock(messages: Record<string, unknown>[]): void {
  const last = messages[messages.length - 1];
  const content = last?.content;
  if (!Array.isArray(content)) return;
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const block: unknown = content[index];
    if (typeof block !== 'object' || block === null) continue;
    const type: unknown = Reflect.get(block, 'type');
    if (typeof type === 'string' && CACHEABLE_WIRE_TYPES.has(type)) {
      content[index] = { ...block, cache_control: { type: 'ephemeral' } };
      return;
    }
  }
}

function stopReasonOf(value: unknown): LlmResponse['stopReason'] {
  return value === 'tool_use' || value === 'max_tokens' ? value : 'end_turn';
}

function errorKindOf(status: number, body = ''): LlmErrorKind {
  // The BODY outranks the status for credentials, because a gateway in front
  // of the model (Azure, a proxy, a load balancer) answers a bad upstream
  // credential with 503 rather than 401 — and 503 otherwise means "retry
  // me", which a wrong API key never outgrows. Misread once, that costs a
  // run per triggering event, blamed on the owner's step instead of the
  // org's model settings.
  if (looksLikeCredentialFailure(body)) return 'auth';
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (looksLikeContextOverflow(body)) return 'context_length';
  if (status === 400 || status === 413 || status === 422) return 'invalid_request';
  // 529 is Anthropic's own overload code; 502/503/504 are what a gateway
  // between us and it returns. All are worth retrying — the OpenAI adapter
  // has always treated 503 this way.
  if (status === 529 || status === 502 || status === 503 || status === 504) return 'overloaded';
  return 'provider_error';
}

/** A mid-stream `error` event's type → the taxonomy. */
function streamErrorKindOf(type: unknown, message: string): LlmErrorKind {
  if (looksLikeCredentialFailure(message)) return 'auth';
  if (looksLikeContextOverflow(message)) return 'context_length';
  switch (type) {
    case 'authentication_error':
    case 'permission_error':
      return 'auth';
    case 'rate_limit_error':
      return 'rate_limit';
    case 'overloaded_error':
      return 'overloaded';
    case 'invalid_request_error':
      return 'invalid_request';
    default:
      return 'provider_error';
  }
}

export class AnthropicProvider implements LlmProvider {
  constructor(private readonly config: AnthropicConfig) {}

  private endpoint(): { baseUrl: string; url: string } {
    // Tolerate a pasted FULL endpoint: the adapter appends /v1/messages
    // itself, so a base URL already ending in it would double the path.
    const baseUrl = (this.config.baseUrl || DEFAULT_BASE_URL)
      .replace(/\/+$/, '')
      .replace(/\/v1\/messages$/, '');
    const version = this.config.apiVersion
      ? `?api-version=${encodeURIComponent(this.config.apiVersion)}`
      : '';
    return { baseUrl, url: `${baseUrl}/v1/messages${version}` };
  }

  private headers(baseUrl: string): Record<string, string> {
    // Azure AI Foundry's gateway validates whichever credential headers it
    // sees, and a pile of them makes it fail ("credential validation
    // failed") even when one is right — so Azure hosts get EXACTLY the
    // headers Foundry's own sample curl sends: Bearer alone. Anthropic
    // direct keeps its own x-api-key alone; other gateways get both.
    const authHeaders: Record<string, string> = isAzureHost(baseUrl)
      ? { authorization: `Bearer ${this.config.apiKey}` }
      : this.config.baseUrl
        ? {
            'x-api-key': this.config.apiKey,
            authorization: `Bearer ${this.config.apiKey}`,
          }
        : { 'x-api-key': this.config.apiKey };
    return {
      'content-type': 'application/json',
      ...authHeaders,
      'anthropic-version': ANTHROPIC_VERSION,
    };
  }

  private body(request: LlmRequest, stream: boolean): Record<string, unknown> {
    const generation = anthropicGeneration(this.config.model);
    const thinking = thinkingOf(request, generation);
    // The API refuses a request whose tools are ALL deferred, and a deferred
    // tool cannot carry a cache marker — so the marker goes on the last tool
    // that is shown up front, and a request with none shows its tools.
    const anyShown = request.tools.some((tool) => !tool.deferred);
    const deferred = (tool: LlmRequest['tools'][number]) => anyShown && tool.deferred === true;
    let lastShown = -1;
    request.tools.forEach((tool, index) => {
      if (!deferred(tool)) lastShown = index;
    });
    const tools = request.tools.map((tool, index) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
      ...(deferred(tool) ? { defer_loading: true } : {}),
      // A breakpoint on the last shown tool: everything up to and including
      // it (tools, then system below) is the stable prefix every call of a
      // run or a chat re-sends. The moving one is on the last message.
      ...(request.promptCache && index === lastShown
        ? { cache_control: { type: 'ephemeral' } }
        : {}),
    }));
    const messages = request.messages.map((message) => ({
      role: message.role,
      content: message.content.flatMap((block) => {
        const wire = toWire(block);
        return wire ? [wire] : [];
      }),
    }));
    if (request.promptCache) markLastBlock(messages);
    // After the marker, so the cached prefix ends before it.
    const note = forcedToolNote(request, generation);
    if (note) messages[messages.length - 1]?.content.push({ type: 'text', text: note });
    const toolChoice = toolChoiceOf(request, generation);
    return {
      model: this.config.model,
      max_tokens: request.maxTokens,
      // Extended thinking only runs at temperature 1, and the newest
      // generation rejects the knob outright, so it is dropped rather
      // than the request rejected.
      ...(request.temperature !== undefined && !thinking && generation.sampling
        ? { temperature: request.temperature }
        : {}),
      ...(thinking ? { thinking } : {}),
      ...(generation.thinking === 'adaptive' && this.config.reasoningEffort
        ? { output_config: { effort: this.config.reasoningEffort } }
        : {}),
      ...(stream ? { stream: true } : {}),
      // With caching on, the system prompt is its own breakpoint too, so a
      // request with no tools still caches its prefix.
      // What changes between calls goes after the marked block, unmarked:
      // a new hour or file list then costs only itself and what follows.
      system: request.promptCache
        ? [
            { type: 'text', text: request.system, cache_control: { type: 'ephemeral' } },
            ...(request.systemTail ? [{ type: 'text', text: request.systemTail }] : []),
          ]
        : systemTextOf(request),
      messages,
      ...(tools.length > 0 ? { tools } : {}),
      ...(toolChoice ? { tool_choice: toolChoice } : {}),
    };
  }

  private async post(
    request: LlmRequest,
    body: Record<string, unknown>,
    signal: AbortSignal,
    callerSignal?: AbortSignal
  ): Promise<Result<Response, LlmErrorKind>> {
    const { baseUrl, url } = this.endpoint();
    const headers = this.headers(baseUrl);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      return err(transportErrorKind(error, callerSignal), {
        message: error instanceof Error ? error.message : String(error),
        cause: { summary: summarizeWireRequest(url, body), url, headers, request: body },
      });
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return err(errorKindOf(response.status, text), {
        message: `Anthropic ${response.status}: ${text.slice(0, 500)}`,
        // The full request — URL (query params included), headers, and
        // body — alongside a redacted summary of the body; see
        // WireRequestCause's doc for why the credential in `headers`
        // is the one part a caller must mask before logging this.
        cause: { summary: summarizeWireRequest(url, body), url, headers, request: body },
      });
    }
    return ok(response);
  }

  async complete(request: LlmRequest): Promise<Result<LlmResponse, LlmErrorKind>> {
    const body = this.body(request, false);
    const posted = await this.post(
      request,
      body,
      AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS)
    );
    if (!posted.ok) return posted;

    const raw: unknown = await posted.val.json().catch(() => ({}));
    const payload: { content?: unknown; stop_reason?: unknown; usage?: unknown } =
      typeof raw === 'object' && raw !== null ? raw : {};

    const content = Array.isArray(payload.content)
      ? payload.content.flatMap((block) => {
          const parsed = fromWire(block);
          return parsed ? [parsed] : [];
        })
      : [];

    return ok({
      content,
      stopReason: stopReasonOf(payload.stop_reason),
      usage: { inputTokens: 0, outputTokens: 0, ...usageOf(payload.usage) },
    });
  }

  async stream(
    request: LlmRequest,
    options: LlmStreamOptions
  ): Promise<Result<LlmResponse, LlmErrorKind>> {
    const body = this.body(request, true);
    const timeout = AbortSignal.timeout(request.timeoutMs ?? STREAM_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const posted = await this.post(request, body, signal, options.signal);
    if (!posted.ok) return posted;
    if (!posted.val.body) {
      return err('provider_error' as const, { message: 'Anthropic returned no stream body.' });
    }

    const accumulator = createAccumulator();
    const emit = (event: LlmStreamEvent) => {
      accumulator.apply(event);
      options.onEvent(event);
    };
    let stopReason: LlmResponse['stopReason'] = 'end_turn';
    let usage: LlmUsage = { inputTokens: 0, outputTokens: 0 };
    let ended = false;

    try {
      for await (const message of readSseEvents(posted.val.body, { idleMs: STREAM_IDLE_MS })) {
        if (signal.aborted) break;
        let parsed: unknown;
        try {
          parsed = JSON.parse(message.data);
        } catch {
          continue;
        }
        const frame: {
          type?: unknown;
          index?: unknown;
          content_block?: unknown;
          delta?: unknown;
          message?: { usage?: unknown };
          usage?: unknown;
          error?: { type?: unknown; message?: unknown };
        } = typeof parsed === 'object' && parsed !== null ? parsed : {};
        const index = typeof frame.index === 'number' ? frame.index : 0;

        switch (frame.type) {
          case 'message_start': {
            const started = usageOf(frame.message?.usage);
            usage = { ...usage, ...started };
            emit({ type: 'message_start', usage: started });
            break;
          }
          case 'content_block_start': {
            const block = fromWire(frame.content_block);
            if (block) {
              // tool_use input arrives as JSON deltas; the start frame's
              // `{}` is a placeholder the accumulator overwrites.
              emit({
                type: 'block_start',
                index,
                block: block.type === 'tool_use' ? { ...block, input: {} } : block,
              });
            }
            break;
          }
          case 'content_block_delta': {
            const delta: {
              type?: unknown;
              text?: unknown;
              thinking?: unknown;
              signature?: unknown;
              partial_json?: unknown;
            } = typeof frame.delta === 'object' && frame.delta !== null ? frame.delta : {};
            if (delta.type === 'text_delta' && typeof delta.text === 'string') {
              emit({ type: 'text_delta', index, text: delta.text });
            } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              emit({ type: 'thinking_delta', index, thinking: delta.thinking });
            } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
              emit({ type: 'signature_delta', index, signature: delta.signature });
            } else if (
              delta.type === 'input_json_delta' &&
              typeof delta.partial_json === 'string'
            ) {
              emit({ type: 'input_json_delta', index, partialJson: delta.partial_json });
            }
            break;
          }
          case 'content_block_stop':
            emit({ type: 'block_stop', index });
            break;
          case 'message_delta': {
            const delta: { stop_reason?: unknown } =
              typeof frame.delta === 'object' && frame.delta !== null ? frame.delta : {};
            if (delta.stop_reason !== undefined) stopReason = stopReasonOf(delta.stop_reason);
            usage = { ...usage, ...usageOf(frame.usage) };
            break;
          }
          case 'message_stop':
            ended = true;
            emit({ type: 'message_end', stopReason, usage });
            break;
          case 'error': {
            const text = typeof frame.error?.message === 'string' ? frame.error.message : '';
            return err(streamErrorKindOf(frame.error?.type, text), {
              message: `Anthropic stream error: ${text.slice(0, 500)}`,
            });
          }
          default:
            // ping, and anything newer than this adapter.
            break;
        }
        if (ended) break;
      }
    } catch (error) {
      return err(transportErrorKind(error, options.signal), {
        message: error instanceof Error ? error.message : String(error),
      });
    }

    if (!ended) {
      if (options.signal?.aborted) return err('aborted' as const, { message: 'Canceled.' });
      if (timeout.aborted) return err('timeout' as const, { message: 'The stream timed out.' });
      return err('provider_error' as const, {
        message: 'The stream ended before the message was complete.',
      });
    }
    return ok(accumulator.response());
  }
}
