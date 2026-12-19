import { ZERO_TOKEN_BREAKDOWN, type TokenBreakdownTotals } from './org-usage';
import { breakdownView, contextLines, inputRows, outputRows } from './token-breakdown.model';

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

  it('says how much came from the cache and how much was written to it', () => {
    const view = breakdownView(
      totals({
        inputTokens: 10_000,
        cacheReadInputTokens: 7_500,
        cacheWriteInputTokens: 1_200,
        input: input({ platform: 10_000 }),
      })
    );
    expect(view.notes).toEqual([
      "Cache: 7.5k of what was read came from the provider's cache (75%), and 1.2k was written to it.",
    ]);
    expect(view.totals).toBe('10.0k read · 0 written');
  });

  it('says what compaction cost, apart from the rows', () => {
    const view = breakdownView(
      totals({ compactionInputTokens: 4_000, compactionOutputTokens: 500 })
    );
    expect(view.notes).toEqual([
      'Compaction: 4.5k tokens went on folding long conversations into summaries, on top of the rows above.',
    ]);
  });

  it('says how much was not broken down', () => {
    const view = breakdownView(
      totals({ unattributedInputTokens: 900, unattributedOutputTokens: 100 })
    );
    expect(view.empty).toBe(true);
    expect(view.notes).toEqual([
      '1.0k tokens are not broken down: calls from before this was recorded, and small one-off calls such as titles.',
    ]);
  });

  it('with nothing spent says nothing', () => {
    expect(breakdownView(totals())).toEqual({
      read: [],
      written: [],
      totals: '0 read · 0 written',
      notes: [],
      empty: true,
    });
  });
});

describe('the context ring’s list', () => {
  it('is empty until a reply has been measured', () => {
    expect(contextLines(null)).toEqual({ lines: [], cached: null });
  });

  it('lists what the last request carried, largest first, and the cached share', () => {
    const view = contextLines({
      input: input({
        platform: 2_000,
        toolDefinitions: 6_000,
        userMessages: 500,
        toolResults: 31_500,
      }),
      cacheReadInputTokens: 30_000,
    });
    expect(view.lines.map((line) => [line.label, line.value, Math.round(line.share)])).toEqual([
      ['Tool results', '31.5k', 79],
      ['Platform context', '8.0k', 20],
      ['Messages', '500', 1],
    ]);
    expect(view.lines[1].detail).toBe('6.0k of it tool definitions');
    expect(view.cached).toBe('30.0k of it read from cache (75%)');
  });

  it('says nothing of the cache when the provider did not', () => {
    expect(
      contextLines({ input: input({ platform: 10 }), cacheReadInputTokens: null }).cached
    ).toBeNull();
  });
});
