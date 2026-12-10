/**
 * The web-search form's "Test search" panel (web-search-test.tsx), with no
 * network or React: the query typed, when the search can be run, and what
 * the route's answer leaves on screen — the answer and its sources, or the
 * failure with the endpoint it went to. Tested in
 * web-search-test.model.test.ts.
 */

import { isRecord, isString, recordOrNull } from '@renkei/guards';

export interface TestCitation {
  url: string;
  title: string | null;
}

/** A search that came back: what the panel draws. */
export interface TestAnswer {
  endpoint: string;
  model: string;
  enabled: boolean;
  durationMs: number;
  text: string;
  citations: TestCitation[];
  queries: string[];
  sources: string[];
  searched: boolean;
  status: string | null;
}

/** A search that did not: the route's message, and where it went. */
export interface TestFailure {
  message: string;
  kind: string | null;
  endpoint: string | null;
  durationMs: number | null;
}

export interface WebSearchTestState {
  query: string;
  running: boolean;
  answer: TestAnswer | null;
  failure: TestFailure | null;
}

export const initialWebSearchTest: WebSearchTestState = {
  query: '',
  running: false,
  answer: null,
  failure: null,
};

export type WebSearchTestAction =
  | { type: 'edit'; query: string }
  | { type: 'running' }
  | { type: 'answered'; answer: TestAnswer }
  | { type: 'failed'; failure: TestFailure };

export function webSearchTestReducer(
  state: WebSearchTestState,
  action: WebSearchTestAction
): WebSearchTestState {
  switch (action.type) {
    case 'edit':
      return { ...state, query: action.query };
    case 'running':
      return { ...state, running: true, answer: null, failure: null };
    case 'answered':
      return { ...state, running: false, answer: action.answer };
    case 'failed':
      return { ...state, running: false, failure: action.failure };
  }
}

/** A search runs once the connector is saved and something is typed, one at a time. */
export function canRunTest(state: WebSearchTestState, configured: boolean): boolean {
  return configured && !state.running && state.query.trim() !== '';
}

/** What the run sends. */
export function testBody(state: WebSearchTestState): { query: string } {
  return { query: state.query.trim() };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The route's answer → what to dispatch. */
export function testResult(status: number, ok: boolean, body: unknown): WebSearchTestAction {
  const record = recordOrNull(body) ?? {};
  const result = recordOrNull(record.result);
  if (!ok || !result) {
    return {
      type: 'failed',
      failure: {
        message: isString(record.error) ? record.error : `Test failed (${status})`,
        kind: isString(record.kind) ? record.kind : null,
        endpoint: isString(record.endpoint) ? record.endpoint : null,
        durationMs: numberOrNull(record.durationMs),
      },
    };
  }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter(isString) : []);
  const citations: TestCitation[] = [];
  for (const entry of Array.isArray(result.citations) ? result.citations : []) {
    if (!isRecord(entry) || !isString(entry.url)) continue;
    citations.push({ url: entry.url, title: isString(entry.title) ? entry.title : null });
  }
  return {
    type: 'answered',
    answer: {
      endpoint: isString(record.endpoint) ? record.endpoint : '',
      model: isString(record.model) ? record.model : '',
      enabled: record.enabled === true,
      durationMs: numberOrNull(record.durationMs) ?? 0,
      text: isString(result.text) ? result.text : '',
      citations,
      queries: strings(result.queries),
      sources: strings(result.sources),
      searched: result.searched === true,
      status: isString(result.status) ? result.status : null,
    },
  };
}

/** Seconds, to one place: "4.2 s". */
export function seconds(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)} s`;
}

/** The line over an answer: did it search, how much, how long. */
export function answerSummary(answer: TestAnswer): string {
  const parts = [
    answer.searched ? 'Searched the web' : 'Answered without searching',
    `${answer.citations.length} ${answer.citations.length === 1 ? 'citation' : 'citations'}`,
  ];
  if (answer.queries.length > 0) {
    parts.push(`${answer.queries.length} ${answer.queries.length === 1 ? 'query' : 'queries'}`);
  }
  parts.push(seconds(answer.durationMs));
  return parts.join(' · ');
}

/**
 * What the operator should know about an answer that came back but is not
 * a working search: the model never called the tool, it found nothing to
 * say, or the provider stopped short. Empty when the search worked.
 */
export function answerWarnings(answer: TestAnswer): string[] {
  const warnings: string[] = [];
  if (!answer.searched) {
    warnings.push(
      'The model answered without calling web search. Check that the deployment supports ' +
        'the web_search tool (Grounding with Bing) on the Responses API.'
    );
  }
  if (!answer.text.trim()) warnings.push('The answer came back empty.');
  if (answer.status) warnings.push(`The provider marked the response "${answer.status}".`);
  if (!answer.enabled) {
    warnings.push(
      'The connector is saved but switched off: nobody else can search until it is enabled.'
    );
  }
  return warnings;
}

/** A hint per failure kind, under the provider's own message. */
export function failureHint(kind: string | null): string | null {
  switch (kind) {
    case 'auth':
      return 'The endpoint refused the key: re-enter the API key for this resource.';
    case 'not_found':
      return 'No such deployment at this endpoint: check the base URL and the deployment name.';
    case 'rate_limit':
      return 'The deployment is rate-limited: try again shortly, or raise its quota.';
    case 'invalid_request':
      return 'The endpoint refused the request: the deployment may not support web search on the Responses API, or the API version is wrong.';
    case 'timeout':
      return 'No answer in time: the server could not finish a search, or its outbound network is held up.';
    case 'network':
      return "The server could not reach the endpoint: check its outbound network (firewall, proxy, egress rules) and the host's DNS.";
    default:
      return null;
  }
}
