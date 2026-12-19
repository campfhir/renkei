/**
 * What a model call's tokens were spent on.
 *
 * A provider reports how many tokens it read and wrote, and how many of
 * those its cache served. It does not say what they were: how much of the
 * prompt was the platform's own text, how much the person typed, how much
 * a tool returned. That split is ours to make. Each part of the request is
 * measured as it is sent (in characters), and the provider's own totals
 * are shared out by those measures, so the buckets always add up to
 * exactly what was billed and only the split between them is an estimate.
 *
 * The buckets, by who put the text there:
 *   - platform: what the platform wrote and nobody typed — its briefs, the
 *     date and who the person is, notes it adds to the conversation;
 *   - toolDefinitions: the names, descriptions and schemas of the tools on
 *     offer, the platform's too, kept apart because they are the part a
 *     chat with many connectors pays most for;
 *   - instructions: what a person wrote to steer it (a space's or a bot's
 *     instructions);
 *   - memory: notes carried into every request;
 *   - files: text and pictures of files, kept in context or attached;
 *   - summary: a folded history's summary;
 *   - userMessages: what the person typed;
 *   - toolResults: what tools returned;
 *   - replies: the model's own earlier replies, sent back as history.
 * What it wrote this call is response, thinking and toolCalls.
 */

import type { LlmContentBlock, LlmMessage, LlmToolDef, LlmUsage } from './contract';

export const INPUT_BUCKETS = [
  'platform',
  'toolDefinitions',
  'instructions',
  'memory',
  'files',
  'summary',
  'userMessages',
  'toolResults',
  'replies',
] as const;
export type InputBucket = (typeof INPUT_BUCKETS)[number];

export const OUTPUT_BUCKETS = ['response', 'thinking', 'toolCalls'] as const;
export type OutputBucket = (typeof OUTPUT_BUCKETS)[number];

export interface TokenBreakdown {
  input: Record<InputBucket, number>;
  output: Record<OutputBucket, number>;
}

/** A stretch of a system prompt and where it came from. */
export interface PromptSection {
  origin: 'platform' | 'instructions' | 'memory' | 'files' | 'summary';
  text: string;
  /**
   * It differs between calls of one conversation (the hour, a file list,
   * memory): sent after the sections that hold, so they stay a prefix the
   * provider can cache (LlmRequest.systemTail).
   */
  changes?: boolean;
}

/** The text a list of sections makes, in the order given. */
export function joinSections(sections: readonly PromptSection[]): string {
  return sections.map((section) => section.text).join('\n\n');
}

/**
 * A request's system prompt from its sections: those that hold first, as
 * `system`, and those that change after them, as `systemTail`.
 */
export function splitSections(sections: readonly PromptSection[]): {
  system: string;
  systemTail?: string;
} {
  const tail = sections.filter((section) => section.changes);
  return {
    system: joinSections(sections.filter((section) => !section.changes)),
    ...(tail.length > 0 ? { systemTail: joinSections(tail) } : {}),
  };
}

export interface BreakdownOptions {
  /**
   * The system prompt in its parts. Left out, the whole of it is the
   * platform's. Whatever of the prompt the parts do not account for (the
   * joins between them) is the platform's too.
   */
  sections?: readonly PromptSection[];
  /**
   * Whose a piece of user-role text is. A person's, unless the caller
   * knows better: a note the platform wrote into the conversation, a file's
   * text put beside the message, a task another model wrote.
   */
  userText?: (text: string) => InputBucket;
}

/**
 * What a picture or a page-rendered document costs is the provider's to
 * say, by its size on the page, not by its bytes. These stand in for it:
 * a picture near the middle of what the providers charge, a document by a
 * few thousand bytes to the page.
 */
const IMAGE_WEIGHT_CHARS = 4_500;
const DOCUMENT_BYTES_PER_CHAR = 12;

/** A breakdown with nothing in it. */
export function emptyBreakdown(): TokenBreakdown {
  return { input: zeroInput(), output: zeroOutput() };
}

function zeroInput(): Record<InputBucket, number> {
  return {
    platform: 0,
    toolDefinitions: 0,
    instructions: 0,
    memory: 0,
    files: 0,
    summary: 0,
    userMessages: 0,
    toolResults: 0,
    replies: 0,
  };
}

function zeroOutput(): Record<OutputBucket, number> {
  return { response: 0, thinking: 0, toolCalls: 0 };
}

function toolCallChars(block: Extract<LlmContentBlock, { type: 'tool_use' }>): number {
  return block.name.length + JSON.stringify(block.input ?? {}).length;
}

function thinkingChars(block: LlmContentBlock): number {
  if (block.type === 'thinking') return block.thinking.length;
  if (block.type === 'redacted_thinking') return block.data.length;
  return 0;
}

/**
 * The size of each part of a request, in characters. A deferred tool
 * weighs nothing until a result has surfaced it: the model is not shown
 * its definition before then.
 */
export function requestWeights(
  request: {
    system: string;
    systemTail?: string;
    messages: readonly LlmMessage[];
    tools: readonly LlmToolDef[];
  },
  options: BreakdownOptions = {}
): Record<InputBucket, number> {
  const weights = zeroInput();
  let accounted = 0;
  for (const section of options.sections ?? []) {
    weights[section.origin] += section.text.length;
    accounted += section.text.length;
  }
  weights.platform += Math.max(
    0,
    request.system.length + (request.systemTail?.length ?? 0) - accounted
  );

  const surfaced = new Set<string>();
  for (const message of request.messages) {
    for (const block of message.content) {
      if (block.type === 'tool_result') {
        for (const name of block.toolReferences ?? []) surfaced.add(name);
      }
    }
  }
  for (const tool of request.tools) {
    if (tool.deferred && !surfaced.has(tool.name)) continue;
    weights.toolDefinitions +=
      tool.name.length + tool.description.length + JSON.stringify(tool.inputSchema).length;
  }

  const userText = options.userText ?? (() => 'userMessages' as const);
  for (const message of request.messages) {
    for (const block of message.content) {
      switch (block.type) {
        case 'text':
          if (message.role === 'assistant') weights.replies += block.text.length;
          else weights[userText(block.text)] += block.text.length;
          break;
        case 'thinking':
        case 'redacted_thinking':
          weights.replies += thinkingChars(block);
          break;
        case 'tool_use':
          weights.replies += toolCallChars(block);
          break;
        case 'tool_result':
          weights.toolResults += block.content.length;
          break;
        case 'image':
          weights.files += IMAGE_WEIGHT_CHARS;
          break;
        case 'document':
          // Base64 is four characters to three bytes.
          weights.files += Math.ceil((block.dataBase64.length * 0.75) / DOCUMENT_BYTES_PER_CHAR);
          break;
      }
    }
  }
  return weights;
}

/** The size of each kind of thing a reply holds, in characters. */
export function replyWeights(content: readonly LlmContentBlock[]): Record<OutputBucket, number> {
  const weights = zeroOutput();
  for (const block of content) {
    if (block.type === 'text') weights.response += block.text.length;
    else if (block.type === 'tool_use') weights.toolCalls += toolCallChars(block);
    else weights.thinking += thinkingChars(block);
  }
  return weights;
}

/**
 * `total` shared out by `weights`, in whole numbers that add up to it
 * exactly: each share rounded down, then what is left over given one at a
 * time to the shares that lost most in the rounding (ties to the earlier
 * key). With nothing to weigh by, all of it goes to `fallback`.
 */
export function apportion<Key extends string>(
  total: number,
  weights: Record<Key, number>,
  fallback: NoInfer<Key>
): Record<Key, number> {
  const keys: Key[] = [];
  for (const key in weights) keys.push(key);
  const shares: Partial<Record<Key, number>> = {};
  for (const key of keys) shares[key] = 0;
  const whole = Math.max(0, Math.round(total));
  const sum = keys.reduce((running, key) => running + Math.max(0, weights[key]), 0);
  if (sum <= 0) {
    shares[fallback] = whole;
    return Object.assign({}, weights, shares);
  }
  const lost: { key: Key; fraction: number }[] = [];
  let given = 0;
  for (const key of keys) {
    const exact = (whole * Math.max(0, weights[key])) / sum;
    const floor = Math.floor(exact);
    shares[key] = floor;
    given += floor;
    lost.push({ key, fraction: exact - floor });
  }
  // A stable sort: equal fractions stay in key order.
  lost.sort((a, b) => b.fraction - a.fraction);
  for (let index = 0; index < whole - given; index += 1) {
    const key = lost[index % lost.length].key;
    shares[key] = (shares[key] ?? 0) + 1;
  }
  return Object.assign({}, weights, shares);
}

/**
 * One call's tokens by what they were. The input buckets add up to
 * `usage.inputTokens` and the output buckets to `usage.outputTokens`.
 * Thinking is the provider's own count where it reports one, and the rest
 * of the output is shared between the response and the tool calls.
 */
export function breakdownOf(
  request: {
    system: string;
    systemTail?: string;
    messages: readonly LlmMessage[];
    tools: readonly LlmToolDef[];
  },
  response: { content: readonly LlmContentBlock[]; usage: LlmUsage },
  options: BreakdownOptions = {}
): TokenBreakdown {
  const input = apportion(response.usage.inputTokens, requestWeights(request, options), 'platform');
  const written = replyWeights(response.content);
  const reasoning = response.usage.reasoningOutputTokens;
  if (reasoning === undefined) {
    return { input, output: apportion(response.usage.outputTokens, written, 'response') };
  }
  const thinking = Math.min(Math.max(0, reasoning), response.usage.outputTokens);
  const rest = apportion(
    response.usage.outputTokens - thinking,
    { response: written.response, toolCalls: written.toolCalls },
    'response'
  );
  return { input, output: { response: rest.response, thinking, toolCalls: rest.toolCalls } };
}

/** Two breakdowns added up: a turn's calls, a run's turns. */
export function addBreakdowns(left: TokenBreakdown | null, right: TokenBreakdown): TokenBreakdown {
  if (left === null) return right;
  const input = zeroInput();
  for (const key of INPUT_BUCKETS) input[key] = left.input[key] + right.input[key];
  const output = zeroOutput();
  for (const key of OUTPUT_BUCKETS) output[key] = left.output[key] + right.output[key];
  return { input, output };
}
