/**
 * The web-search form's "Test search" panel (web-search-test.model.ts), as
 * an operator checking the connector would describe it. The browser spec
 * (web-search-test.spec.ts) keeps that the panel reaches the route and
 * draws its answer on the real server.
 */

import {
  answerSummary,
  answerWarnings,
  canRunTest,
  failureHint,
  initialWebSearchTest,
  testBody,
  testResult,
  webSearchTestReducer,
  type TestAnswer,
  type WebSearchTestAction,
} from './web-search-test.model';

const run = (actions: WebSearchTestAction[], from = initialWebSearchTest) =>
  actions.reduce(webSearchTestReducer, from);

const ROUTE_ANSWER = {
  ok: true,
  endpoint: 'https://contoso.openai.azure.com/openai/v1/responses',
  model: 'gpt-5.5',
  enabled: true,
  durationMs: 4210,
  result: {
    text: 'Renkei is a Japanese word for coordination.',
    citations: [
      { url: 'https://example.org/renkei', title: 'Renkei' },
      { url: 'https://example.org/other', title: null },
    ],
    queries: ['what does renkei mean'],
    sources: ['https://example.org/renkei'],
    searched: true,
    status: null,
  },
};

const answerOf = (body: unknown): TestAnswer => {
  const action = testResult(200, true, body);
  if (action.type !== 'answered') throw new Error(`expected an answer, got ${action.type}`);
  return action.answer;
};

describe('running a test search', () => {
  it('cannot run before the connector is saved', () => {
    expect(canRunTest(run([{ type: 'edit', query: 'news' }]), false)).toBe(false);
  });

  it('cannot run with nothing typed', () => {
    expect(canRunTest(run([{ type: 'edit', query: '   ' }]), true)).toBe(false);
  });

  it('cannot run a second search while one is under way', () => {
    const running = run([{ type: 'edit', query: 'news' }, { type: 'running' }]);
    expect(canRunTest(running, true)).toBe(false);
  });

  it('sends the query trimmed', () => {
    expect(testBody(run([{ type: 'edit', query: '  latest news  ' }]))).toEqual({
      query: 'latest news',
    });
  });

  it('a new run clears the last answer and the last failure', () => {
    const failed = run([
      { type: 'edit', query: 'news' },
      { type: 'running' },
      { type: 'failed', failure: { message: 'no', kind: null, endpoint: null, durationMs: null } },
      { type: 'running' },
    ]);
    expect(failed).toMatchObject({ running: true, answer: null, failure: null });
  });
});

describe('a search that came back', () => {
  it('shows the answer, its citations and the queries the model ran', () => {
    const answered = run([{ type: 'running' }, testResult(200, true, ROUTE_ANSWER)]);
    expect(answered.running).toBe(false);
    expect(answered.answer).toEqual({
      endpoint: 'https://contoso.openai.azure.com/openai/v1/responses',
      model: 'gpt-5.5',
      enabled: true,
      durationMs: 4210,
      text: 'Renkei is a Japanese word for coordination.',
      citations: [
        { url: 'https://example.org/renkei', title: 'Renkei' },
        { url: 'https://example.org/other', title: null },
      ],
      queries: ['what does renkei mean'],
      sources: ['https://example.org/renkei'],
      searched: true,
      status: null,
    });
  });

  it('says it searched, how much and how long', () => {
    expect(answerSummary(answerOf(ROUTE_ANSWER))).toBe(
      'Searched the web · 2 citations · 1 query · 4.2 s'
    );
  });

  it('a working search raises no warning', () => {
    expect(answerWarnings(answerOf(ROUTE_ANSWER))).toEqual([]);
  });

  it('warns when the model answered without searching', () => {
    const answer = answerOf({
      ...ROUTE_ANSWER,
      result: { ...ROUTE_ANSWER.result, searched: false, queries: [], citations: [] },
    });
    expect(answerSummary(answer)).toBe('Answered without searching · 0 citations · 4.2 s');
    expect(answerWarnings(answer)).toEqual([expect.stringMatching(/without calling web search/)]);
  });

  it('warns about an empty answer, an incomplete response and a switched-off connector', () => {
    const answer = answerOf({
      ...ROUTE_ANSWER,
      enabled: false,
      result: { ...ROUTE_ANSWER.result, text: '', status: 'incomplete' },
    });
    expect(answerWarnings(answer)).toEqual([
      'The answer came back empty.',
      'The provider marked the response "incomplete".',
      expect.stringMatching(/switched off/),
    ]);
  });
});

describe('a search that failed', () => {
  it("shows the provider's message, the kind and the endpoint it went to", () => {
    const failed = run([
      { type: 'running' },
      testResult(502, false, {
        error: 'Could not reach the web-search endpoint: fetch failed',
        kind: 'network',
        endpoint: 'https://contoso.openai.azure.com/openai/v1/responses',
        durationMs: 30,
      }),
    ]);
    expect(failed.running).toBe(false);
    expect(failed.answer).toBeNull();
    expect(failed.failure).toEqual({
      message: 'Could not reach the web-search endpoint: fetch failed',
      kind: 'network',
      endpoint: 'https://contoso.openai.azure.com/openai/v1/responses',
      durationMs: 30,
    });
    expect(failureHint('network')).toMatch(/outbound network/);
  });

  it('a refusal before any search (nothing saved) says why, with no endpoint', () => {
    expect(testResult(409, false, { error: 'Save the configuration first.' })).toEqual({
      type: 'failed',
      failure: {
        message: 'Save the configuration first.',
        kind: null,
        endpoint: null,
        durationMs: null,
      },
    });
  });

  it('an answer with no body says the status', () => {
    expect(testResult(500, false, null)).toMatchObject({
      failure: { message: 'Test failed (500)' },
    });
  });

  it('a kind with no hint gets none', () => {
    expect(failureHint('provider_error')).toBeNull();
    expect(failureHint(null)).toBeNull();
  });
});
