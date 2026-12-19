import type { LlmMessage, LlmToolDef } from './contract';
import {
  INPUT_BUCKETS,
  OUTPUT_BUCKETS,
  addBreakdowns,
  apportion,
  breakdownOf,
  joinSections,
  requestWeights,
  splitSections,
  type PromptSection,
} from './usage-breakdown';

const tool = (name: string, extra: Partial<LlmToolDef> = {}): LlmToolDef => ({
  name,
  description: 'd'.repeat(90),
  inputSchema: {},
  ...extra,
});

const sum = (record: Record<string, number>) =>
  Object.values(record).reduce((total, value) => total + value, 0);

describe('sharing a total out', () => {
  it('gives whole numbers that add up to the total', () => {
    const shares = apportion(100, { a: 1, b: 1, c: 1 }, 'a');
    expect(sum(shares)).toBe(100);
    // The one left over goes to the earliest of the equal shares.
    expect(shares).toEqual({ a: 34, b: 33, c: 33 });
  });

  it('gives what is left over to the shares that lost most in the rounding', () => {
    expect(apportion(10, { a: 26, b: 37, c: 37 }, 'a')).toEqual({ a: 2, b: 4, c: 4 });
  });

  it('puts all of it in the fallback when there is nothing to weigh by', () => {
    expect(apportion(42, { a: 0, b: 0 }, 'b')).toEqual({ a: 0, b: 42 });
  });
});

describe('what a request is made of', () => {
  const sections: PromptSection[] = [
    { origin: 'platform', text: 'p'.repeat(400) },
    { origin: 'instructions', text: 'i'.repeat(200) },
    { origin: 'memory', text: 'm'.repeat(100) },
    { origin: 'files', text: 'f'.repeat(300) },
    { origin: 'summary', text: 's'.repeat(50) },
  ];
  const system = joinSections(sections);

  it('counts each part of the system prompt under who wrote it, the joins as the platform', () => {
    const weights = requestWeights({ system, messages: [], tools: [] }, { sections });
    expect(weights.platform).toBe(400 + 4 * 2);
    expect(weights.instructions).toBe(200);
    expect(weights.memory).toBe(100);
    expect(weights.files).toBe(300);
    expect(weights.summary).toBe(50);
  });

  it('counts a system prompt nobody split as the platform', () => {
    expect(requestWeights({ system, messages: [], tools: [] }).platform).toBe(system.length);
  });

  it('counts the conversation by who wrote each block', () => {
    const messages: LlmMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'u'.repeat(70) }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 't'.repeat(30) },
          { type: 'text', text: 'a'.repeat(20) },
          { type: 'tool_use', id: '1', name: 'look', input: {} },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', toolUseId: '1', content: 'r'.repeat(500) }],
      },
    ];
    const weights = requestWeights({ system: '', messages, tools: [] });
    expect(weights.userMessages).toBe(70);
    expect(weights.replies).toBe(30 + 20 + 'look'.length + 2);
    expect(weights.toolResults).toBe(500);
  });

  it('lets the caller say a piece of user text was the platform’s or a file’s', () => {
    const messages: LlmMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'text', text: '[note] woke' },
          { type: 'text', text: '[file] abc' },
          { type: 'text', text: 'hello' },
        ],
      },
    ];
    const weights = requestWeights(
      { system: '', messages, tools: [] },
      {
        userText: (text) =>
          text.startsWith('[note]')
            ? 'platform'
            : text.startsWith('[file]')
              ? 'files'
              : 'userMessages',
      }
    );
    expect(weights).toMatchObject({ platform: 11, files: 10, userMessages: 5 });
  });

  it('does not count a deferred tool until a result has surfaced it', () => {
    const tools = [
      tool('shown'),
      tool('hidden', { deferred: true }),
      tool('found', { deferred: true }),
    ];
    const one = 'shown'.length + 90 + 2;
    expect(requestWeights({ system: '', messages: [], tools }).toolDefinitions).toBe(one);
    const messages: LlmMessage[] = [
      {
        role: 'user',
        content: [{ type: 'tool_result', toolUseId: '1', content: '', toolReferences: ['found'] }],
      },
    ];
    expect(requestWeights({ system: '', messages, tools }).toolDefinitions).toBe(one * 2);
  });

  it('counts pictures and documents as files', () => {
    const messages: LlmMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'image', mediaType: 'image/png', dataBase64: 'x'.repeat(10) },
          { type: 'document', mediaType: 'application/pdf', dataBase64: 'x'.repeat(16_000) },
        ],
      },
    ];
    expect(requestWeights({ system: '', messages, tools: [] }).files).toBe(4_500 + 1_000);
  });
});

describe('one call broken down', () => {
  const request = {
    system: 'p'.repeat(300),
    messages: [
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'u'.repeat(100) }] },
    ],
    tools: [],
  };

  it('adds up to exactly what the provider counted', () => {
    const breakdown = breakdownOf(request, {
      content: [
        { type: 'thinking', thinking: 't'.repeat(10) },
        { type: 'text', text: 'a'.repeat(25) },
        { type: 'tool_use', id: '1', name: 'look', input: { q: 'x' } },
      ],
      usage: { inputTokens: 1_001, outputTokens: 77 },
    });
    expect(sum(breakdown.input)).toBe(1_001);
    expect(sum(breakdown.output)).toBe(77);
    expect(breakdown.input.platform).toBe(751);
    expect(breakdown.input.userMessages).toBe(250);
    expect(Object.keys(breakdown.input)).toEqual([...INPUT_BUCKETS]);
    expect(Object.keys(breakdown.output)).toEqual([...OUTPUT_BUCKETS]);
  });

  it('takes the provider’s own count of thinking where it gives one', () => {
    const breakdown = breakdownOf(request, {
      // The reasoning never came back as text: only the count says it happened.
      content: [{ type: 'text', text: 'a'.repeat(25) }],
      usage: { inputTokens: 10, outputTokens: 500, reasoningOutputTokens: 380 },
    });
    expect(breakdown.output).toEqual({ response: 120, thinking: 380, toolCalls: 0 });
  });

  it('never counts more thinking than was written', () => {
    const breakdown = breakdownOf(request, {
      content: [],
      usage: { inputTokens: 10, outputTokens: 50, reasoningOutputTokens: 80 },
    });
    expect(breakdown.output).toEqual({ response: 0, thinking: 50, toolCalls: 0 });
  });

  it('adds two calls up bucket by bucket', () => {
    const one = breakdownOf(request, { content: [], usage: { inputTokens: 400, outputTokens: 0 } });
    const both = addBreakdowns(addBreakdowns(null, one), one);
    expect(both.input.platform).toBe(600);
    expect(both.input.userMessages).toBe(200);
  });
});

describe('a system prompt in two parts', () => {
  const sections = [
    { origin: 'platform' as const, text: 'You are Renkei.' },
    { origin: 'platform' as const, text: 'It is 10:00.', changes: true },
    { origin: 'instructions' as const, text: 'Be brief.' },
    { origin: 'memory' as const, text: 'Ship date is Friday.', changes: true },
  ];

  it('puts what holds first and what changes after it', () => {
    expect(splitSections(sections)).toEqual({
      system: 'You are Renkei.\n\nBe brief.',
      systemTail: 'It is 10:00.\n\nShip date is Friday.',
    });
  });

  it('has no tail when nothing changes', () => {
    expect(splitSections([sections[0], sections[2]])).toEqual({
      system: 'You are Renkei.\n\nBe brief.',
    });
  });

  it('weighs both parts by their sections', () => {
    const weights = requestWeights(
      { ...splitSections(sections), messages: [], tools: [] },
      { sections }
    );
    expect(weights.platform).toBe('You are Renkei.'.length + 'It is 10:00.'.length + 4);
    expect(weights.instructions).toBe('Be brief.'.length);
    expect(weights.memory).toBe('Ship date is Friday.'.length);
  });
});
