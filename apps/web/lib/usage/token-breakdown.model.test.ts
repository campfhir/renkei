import { ZERO_TOKEN_BREAKDOWN, type TokenBreakdownTotals } from './org-usage';
import {
  breakdownView,
  contextKinds,
  contextLines,
  inputRows,
  outputRows,
} from './token-breakdown.model';

jest.mock('@renkei/db', () => ({}));

const totals = (patch: Partial<TokenBreakdownTotals> = {}): TokenBreakdownTotals => ({
  ...ZERO_TOKEN_BREAKDOWN,
  ...patch,
});

const input = (patch: Partial<TokenBreakdownTotals['input']>) => ({
  ...ZERO_TOKEN_BREAKDOWN.input,
  ...patch,
});

describe('where tokens go', () => {
  it('counts the tool definitions in the platform’s own context, and names them beside it', () => {
    const [row] = inputRows({
      input: input({ platform: 3_000, toolDefinitions: 9_000 }),
      output: ZERO_TOKEN_BREAKDOWN.output,
    });
    expect(row).toMatchObject({
      key: 'platform',
      label: 'Platform context',
      tokens: 12_000,
      share: 100,
      detail: '9.0k of it tool definitions',
    });
  });

  it('lists what the model read largest first, with each row’s share of it', () => {
    const rows = inputRows({
      input: input({ platform: 100, userMessages: 50, toolResults: 600, replies: 250 }),
      output: ZERO_TOKEN_BREAKDOWN.output,
    });
    expect(rows.map((row) => [row.label, row.share])).toEqual([
      ['Tool results', 60],
      ['Earlier replies', 25],
      ['Platform context', 10],
      ['Messages', 5],
    ]);
  });

  it('leaves out a bucket with nothing in it', () => {
    const rows = inputRows({
      input: input({ files: 10 }),
      output: ZERO_TOKEN_BREAKDOWN.output,
    });
    expect(rows.map((row) => row.key)).toEqual(['files']);
    expect(rows[0].detail).toBeNull();
  });

  it('lists what the model wrote as response, thinking and tool calls', () => {
    const rows = outputRows({
      input: ZERO_TOKEN_BREAKDOWN.input,
      output: { response: 30, thinking: 60, toolCalls: 10 },
    });
    expect(rows.map((row) => [row.label, row.share])).toEqual([
      ['Response', 30],
      ['Thinking', 60],
      ['Tool calls', 10],
    ]);
  });

  it('leaves the cache to the bar over it: no line of its own', () => {
    const view = breakdownView(
      totals({
        inputTokens: 10_000,
        cacheReadInputTokens: 7_500,
        cacheWriteInputTokens: 1_200,
        input: input({ platform: 10_000 }),
      })
    );
    expect(view.read.map((row) => row.key)).toEqual(['platform']);
    expect(view.totals).toBe('10.0k read · 0 written');
  });

  it('gives compaction a row on each side, sorted in with the rest', () => {
    const view = breakdownView(
      totals({
        unsplit: [{ purpose: 'compaction', inputTokens: 4_000, outputTokens: 500 }],
        input: input({ toolResults: 5_000, userMessages: 1_000 }),
        output: { response: 1_500, thinking: 0, toolCalls: 0 },
      })
    );
    expect(view.read.map((row) => [row.label, row.tokens, row.share])).toEqual([
      ['Tool results', 5_000, 50],
      ['Compaction', 4_000, 40],
      ['Messages', 1_000, 10],
    ]);
    expect(view.written.map((row) => [row.label, row.tokens, row.share])).toEqual([
      ['Response', 1_500, 75],
      ['Compaction', 500, 25],
    ]);
  });

  it('puts calls with no row of their own under Other, last whatever its size', () => {
    const view = breakdownView(
      totals({
        unsplit: [
          { purpose: 'chat', inputTokens: 500, outputTokens: 60 },
          { purpose: 'context_window', inputTokens: 400, outputTokens: 40 },
        ],
        input: input({ userMessages: 100 }),
      })
    );
    expect(view.read.map((row) => [row.label, row.share])).toEqual([
      ['Messages', 10],
      ['Other', 90],
    ]);
    expect(view.written.map((row) => [row.label, row.share])).toEqual([['Other', 100]]);
  });

  it('gives briefings, projects, CI and the organization’s upkeep a row each', () => {
    const view = breakdownView(
      totals({
        unsplit: [
          { purpose: 'agent_description', inputTokens: 10, outputTokens: 1 },
          { purpose: 'agent_draft', inputTokens: 20, outputTokens: 1 },
          { purpose: 'agent_memory', inputTokens: 30, outputTokens: 1 },
          { purpose: 'briefing', inputTokens: 500, outputTokens: 1 },
          { purpose: 'ci_block_draft', inputTokens: 100, outputTokens: 1 },
          { purpose: 'knowledge_keywords', inputTokens: 40, outputTokens: 1 },
          { purpose: 'pipeline_assistant', inputTokens: 100, outputTokens: 1 },
          { purpose: 'project_file_details', inputTokens: 100, outputTokens: 1 },
          { purpose: 'project_lead', inputTokens: 100, outputTokens: 1 },
          { purpose: 'project_update', inputTokens: 100, outputTokens: 1 },
        ],
      })
    );
    expect(view.read.map((row) => [row.label, row.tokens])).toEqual([
      ['Briefings', 500],
      ['Projects', 300],
      ['CI assistance', 200],
      ['Bot maintenance', 60],
      ['Knowledge indexing', 40],
    ]);
    expect(view.written.map((row) => [row.label, row.tokens])).toEqual([
      ['Briefings', 1],
      ['Projects', 3],
      ['CI assistance', 2],
      ['Bot maintenance', 3],
      ['Knowledge indexing', 1],
    ]);
  });

  it('leaves out the rows of what somebody has not used', () => {
    const view = breakdownView(
      totals({ unsplit: [{ purpose: 'briefing', inputTokens: 5, outputTokens: 0 }] })
    );
    expect(view.read.map((row) => row.label)).toEqual(['Briefings']);
    expect(view.written).toEqual([]);
  });

  it('adds up to every token in the window', () => {
    const view = breakdownView(
      totals({
        inputTokens: 10_000,
        outputTokens: 3_000,
        input: input({ platform: 7_000 }),
        output: { response: 2_000, thinking: 0, toolCalls: 0 },
        unsplit: [
          { purpose: 'compaction', inputTokens: 2_000, outputTokens: 600 },
          { purpose: 'optimize', inputTokens: 1_000, outputTokens: 400 },
        ],
      })
    );
    expect(view.totals).toBe('10.0k read · 3.0k written');
  });

  it('with nothing spent has no rows', () => {
    expect(breakdownView(totals())).toEqual({
      read: [],
      written: [],
      totals: '0 read · 0 written',
    });
  });
});

describe('the context ring’s list', () => {
  it('is empty until a reply has been measured', () => {
    expect(contextLines(null)).toEqual([]);
  });

  const context = {
    input: input({
      platform: 2_000,
      toolDefinitions: 6_000,
      userMessages: 500,
      toolResults: 31_500,
    }),
    outputTokens: 1_000,
    cacheReadInputTokens: 30_000,
    cacheWriteInputTokens: 8_000,
  };

  it('lists what the last request carried, largest first', () => {
    const lines = contextLines(context);
    expect(lines.map((line) => [line.label, line.value, Math.round(line.share)])).toEqual([
      ['Tool results', '31.5k', 79],
      ['Platform context', '8.0k', 20],
      ['Messages', '500', 1],
    ]);
    expect(lines[1].detail).toBe('6.0k of it tool definitions');
  });

  it('hands the bar the request as the provider counted it, and the reply', () => {
    expect(contextKinds(context)).toEqual({
      inputTokens: 40_000,
      outputTokens: 1_000,
      cacheReadInputTokens: 30_000,
      cacheWriteInputTokens: 8_000,
    });
  });
});
