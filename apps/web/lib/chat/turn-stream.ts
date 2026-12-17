/**
 * What one streamed model reply does to the reply being drawn: the blocks
 * kept as they arrive (saved by the heartbeat if the call never finishes)
 * and what the person's view is told of each event. Pure, so the order of
 * events can be tested without a model; turn-model-call.ts feeds it.
 */
import type { LlmContentBlock, LlmStreamEvent } from '@renkei/agent-llm';
import type { ChatStreamEvent } from './stream-events';
import { toChatBlock } from './views';

type ToolUseBlock = Extract<LlmContentBlock, { type: 'tool_use' }>;

/** The streamed blocks once `event` has arrived: a new array when it changed one, `blocks` itself when not. `blocks` is never changed. */
export function mirrorEvent(blocks: LlmContentBlock[], event: LlmStreamEvent): LlmContentBlock[] {
  switch (event.type) {
    case 'block_start':
      return withBlock(blocks, event.index, { ...event.block });
    case 'text_delta': {
      const block = blocks[event.index];
      return block?.type === 'text'
        ? withBlock(blocks, event.index, { type: 'text', text: block.text + event.text })
        : blocks;
    }
    case 'thinking_delta': {
      const block = blocks[event.index];
      return block?.type === 'thinking'
        ? withBlock(blocks, event.index, { ...block, thinking: block.thinking + event.thinking })
        : blocks;
    }
    case 'signature_delta': {
      const block = blocks[event.index];
      return block?.type === 'thinking'
        ? withBlock(blocks, event.index, {
            ...block,
            signature: (block.signature ?? '') + event.signature,
          })
        : blocks;
    }
    case 'input_json_delta': {
      // Kept on the block itself, not just told to the view: if the call
      // ends (timeout, error, cancel) before this block's own block_stop,
      // these blocks are what gets saved, and the block would otherwise
      // still be the `{}` placeholder block_start opened with — see
      // LlmContentBlock's `partialJson` doc. A normal finish replaces the
      // whole block from the assembled reply, which never carries this.
      const block = blocks[event.index];
      return block?.type === 'tool_use'
        ? withBlock(blocks, event.index, {
            ...block,
            partialJson: (block.partialJson ?? '') + event.partialJson,
          })
        : blocks;
    }
    default:
      // block_stop: the parsed input arrives with the assembled reply.
      return blocks;
  }
}

/** What the person's view is told of one stream event, if anything. */
export function viewEventOf(messageId: string, event: LlmStreamEvent): ChatStreamEvent | null {
  switch (event.type) {
    case 'block_start':
      return {
        type: 'block_start',
        messageId,
        index: event.index,
        block: toChatBlock(event.block),
      };
    case 'text_delta':
      return { type: 'text_delta', messageId, index: event.index, text: event.text };
    case 'thinking_delta':
      return { type: 'thinking_delta', messageId, index: event.index, thinking: event.thinking };
    case 'input_json_delta':
      return {
        type: 'input_json_delta',
        messageId,
        index: event.index,
        partialJson: event.partialJson,
      };
    default:
      // A signature is the provider's, not the person's; block_stop is
      // told once the assembled reply says what the block ended as.
      return null;
  }
}

function withBlock(
  blocks: LlmContentBlock[],
  index: number,
  block: LlmContentBlock
): LlmContentBlock[] {
  const next = [...blocks];
  next[index] = block;
  return next;
}

/**
 * The tool calls of `content` whose arguments were cut off mid-stream (the
 * reply ran out of output room). The assembled reply parses a cut-off call
 * and one that took no arguments alike, to `{}`; only the raw text the
 * stream kept (`streamed`, in the same order) tells them apart.
 */
export function truncatedToolIds(
  streamed: LlmContentBlock[],
  content: LlmContentBlock[]
): Set<string> {
  return new Set(
    content
      .filter(
        (block, index): block is ToolUseBlock =>
          block.type === 'tool_use' && isTruncatedToolInput(partialJsonOf(streamed[index]))
      )
      .map((block) => block.id)
  );
}

/** Non-empty raw JSON that does not parse. */
function isTruncatedToolInput(raw: string | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return false;
  try {
    JSON.parse(trimmed);
    return false;
  } catch {
    return true;
  }
}

function partialJsonOf(block: LlmContentBlock | undefined): string | undefined {
  return block?.type === 'tool_use' ? block.partialJson : undefined;
}
