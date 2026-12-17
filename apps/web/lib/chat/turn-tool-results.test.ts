/**
 * What the model reads back for one tool call (turn-tool-results.ts's
 * toolResultBlock). Which calls are refused, asked about or run is
 * turn-runner.model.test.ts's; that they run is turn-runner.test.ts's.
 */

import type { McpToolResult } from '@renkei/mcp-client';
import { toolResultBlock, type ToolResultOf } from './turn-tool-results';

function answered(outcome: McpToolResult, more: Partial<ToolResultOf> = {}): ToolResultOf {
  return {
    toolUseId: 'call-1',
    name: 'search',
    outcome,
    uiResourceUri: undefined,
    durationMs: 120,
    ...more,
  };
}

const text = (value: string): McpToolResult => ({
  content: [{ type: 'text', text: value }],
  isError: false,
  meta: {},
});

describe('a tool result', () => {
  it("reads the tool's text and how long it ran", () => {
    expect(toolResultBlock(answered(text('3 invoices')), 1_000)).toEqual({
      type: 'tool_result',
      toolUseId: 'call-1',
      content: '3 invoices',
      durationMs: 120,
    });
  });

  it('says a refused call never ran by giving it no duration', () => {
    const refused = answered(
      { content: [{ type: 'text', text: 'The person denied this.' }], isError: true, meta: {} },
      { durationMs: null }
    );
    expect(toolResultBlock(refused, 1_000)).toEqual({
      type: 'tool_result',
      toolUseId: 'call-1',
      content: 'The person denied this.',
      isError: true,
    });
  });

  it('says something for an answer with no text', () => {
    expect(
      toolResultBlock(answered({ content: [], isError: false, meta: {} }), 1_000)
    ).toMatchObject({ content: '(no output)' });
    expect(
      toolResultBlock(answered({ content: [], isError: true, meta: {} }), 1_000)
    ).toMatchObject({ content: 'The tool failed.' });
  });

  it('clips a long answer and says how much was cut', () => {
    const block = toolResultBlock(answered(text('x'.repeat(50))), 10);
    expect(block).toMatchObject({ content: expect.stringMatching(/^x{10}\n…\[40 more/) });
  });

  it("keeps a widget's binding and its data, even when the call failed", () => {
    const outcome: McpToolResult = {
      content: [{ type: 'text', text: 'Not found' }],
      isError: true,
      structuredContent: { key: 'ABC-1' },
      meta: {},
    };
    expect(
      toolResultBlock(answered(outcome, { uiResourceUri: 'ui://issue-preview' }), 1_000)
    ).toMatchObject({
      isError: true,
      uiResourceUri: 'ui://issue-preview',
      structuredContent: { key: 'ABC-1' },
    });
  });

  it("drops a plain tool's structured data: only a card draws from it", () => {
    const outcome: McpToolResult = { ...text('ok'), structuredContent: { rows: 3 } };
    expect(toolResultBlock(answered(outcome), 1_000)).not.toHaveProperty('structuredContent');
  });

  it('keeps the chart a chart tool fetched rows for', () => {
    const outcome: McpToolResult = { ...text('Shown.'), structuredContent: { chart: {} } };
    expect(toolResultBlock(answered(outcome, { name: 'chat_show_chart' }), 1_000)).toHaveProperty(
      'structuredContent',
      { chart: {} }
    );
  });
});
