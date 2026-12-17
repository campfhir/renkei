/**
 * What a streamed reply draws and keeps as it arrives (turn-stream.ts):
 * the blocks saved if the call never finishes, and what the view is told.
 */

import type { LlmContentBlock, LlmStreamEvent } from '@renkei/agent-llm';
import { mirrorEvent, truncatedToolIds, viewEventOf } from './turn-stream';

function streamed(events: LlmStreamEvent[]): LlmContentBlock[] {
  return events.reduce<LlmContentBlock[]>(mirrorEvent, []);
}

const toolStart: LlmStreamEvent = {
  type: 'block_start',
  index: 0,
  block: { type: 'tool_use', id: 'call-1', name: 'search', input: {} },
};

describe('the streamed blocks', () => {
  it('builds text up delta by delta', () => {
    expect(
      streamed([
        { type: 'block_start', index: 0, block: { type: 'text', text: '' } },
        { type: 'text_delta', index: 0, text: 'Hello, ' },
        { type: 'text_delta', index: 0, text: 'Ada.' },
        { type: 'block_stop', index: 0 },
      ])
    ).toEqual([{ type: 'text', text: 'Hello, Ada.' }]);
  });

  it('keeps thinking and its signature on the thinking block', () => {
    expect(
      streamed([
        { type: 'block_start', index: 0, block: { type: 'thinking', thinking: '' } },
        { type: 'thinking_delta', index: 0, thinking: 'Look it ' },
        { type: 'thinking_delta', index: 0, thinking: 'up first.' },
        { type: 'signature_delta', index: 0, signature: 'sig-a' },
        { type: 'signature_delta', index: 0, signature: 'sig-b' },
      ])
    ).toEqual([{ type: 'thinking', thinking: 'Look it up first.', signature: 'sig-asig-b' }]);
  });

  it("keeps a tool call's arguments as they arrive, for a call that never finishes", () => {
    expect(
      streamed([
        toolStart,
        { type: 'input_json_delta', index: 0, partialJson: '{"query":' },
        { type: 'input_json_delta', index: 0, partialJson: '"invoices' },
      ])
    ).toEqual([
      {
        type: 'tool_use',
        id: 'call-1',
        name: 'search',
        input: {},
        partialJson: '{"query":"invoices',
      },
    ]);
  });

  it('ignores a delta for a block of another kind', () => {
    const blocks = streamed([
      toolStart,
      { type: 'text_delta', index: 0, text: 'stray' },
      { type: 'thinking_delta', index: 1, thinking: 'nothing opened here' },
    ]);
    expect(blocks).toEqual([{ type: 'tool_use', id: 'call-1', name: 'search', input: {} }]);
  });

  it('leaves the blocks it was given as they were', () => {
    const before: LlmContentBlock[] = [{ type: 'text', text: 'Hi' }];
    const after = mirrorEvent(before, { type: 'text_delta', index: 0, text: ' there' });
    expect(before).toEqual([{ type: 'text', text: 'Hi' }]);
    expect(after).toEqual([{ type: 'text', text: 'Hi there' }]);
  });
});

describe('what the view is told', () => {
  it('is told each block as it opens and each delta of text, thinking and arguments', () => {
    expect(viewEventOf('m1', toolStart)).toEqual({
      type: 'block_start',
      messageId: 'm1',
      index: 0,
      block: expect.objectContaining({ type: 'tool_use', name: 'search' }),
    });
    expect(viewEventOf('m1', { type: 'text_delta', index: 1, text: 'Hi' })).toEqual({
      type: 'text_delta',
      messageId: 'm1',
      index: 1,
      text: 'Hi',
    });
    expect(viewEventOf('m1', { type: 'thinking_delta', index: 0, thinking: 'Hm' })).toEqual({
      type: 'thinking_delta',
      messageId: 'm1',
      index: 0,
      thinking: 'Hm',
    });
    expect(viewEventOf('m1', { type: 'input_json_delta', index: 0, partialJson: '{' })).toEqual({
      type: 'input_json_delta',
      messageId: 'm1',
      index: 0,
      partialJson: '{',
    });
  });

  it('is not told a signature, a block stop or the message bounds', () => {
    expect(viewEventOf('m1', { type: 'signature_delta', index: 0, signature: 's' })).toBeNull();
    expect(viewEventOf('m1', { type: 'block_stop', index: 0 })).toBeNull();
    expect(viewEventOf('m1', { type: 'message_start' })).toBeNull();
  });
});

describe('a tool call cut off mid-argument', () => {
  const reply: LlmContentBlock[] = [
    { type: 'text', text: 'Searching.' },
    { type: 'tool_use', id: 'cut', name: 'search', input: {} },
    { type: 'tool_use', id: 'empty', name: 'list', input: {} },
    { type: 'tool_use', id: 'whole', name: 'search', input: { query: 'x' } },
  ];

  it('is told apart from one that took no arguments by the raw text the stream kept', () => {
    const kept: LlmContentBlock[] = [
      { type: 'text', text: 'Searching.' },
      { type: 'tool_use', id: 'cut', name: 'search', input: {}, partialJson: '{"query":"inv' },
      { type: 'tool_use', id: 'empty', name: 'list', input: {} },
      { type: 'tool_use', id: 'whole', name: 'search', input: {}, partialJson: '{"query":"x"}' },
    ];
    expect([...truncatedToolIds(kept, reply)]).toEqual(['cut']);
  });

  it('is none when nothing streamed (a provider that answered whole)', () => {
    expect(truncatedToolIds([], reply).size).toBe(0);
  });
});
