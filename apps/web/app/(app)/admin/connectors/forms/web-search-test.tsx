'use client';

import { FormEvent, useReducer } from 'react';
import { Button, Notice, insetClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import { inputClass, labelClass, hintClass } from './shared';
import {
  answerSummary,
  answerWarnings,
  canRunTest,
  failureHint,
  initialWebSearchTest,
  seconds,
  testBody,
  testResult,
  webSearchTestReducer,
} from './web-search-test.model';

const TEST_URL = '/api/admin/connectors/web-search/test';

/**
 * "Test search" under the web-search form: one real search through the
 * saved deployment, its answer and sources drawn here — so an operator
 * sees whether the model searches and answers without opening a chat.
 * Its own form, so Enter in the query runs the search and never saves.
 */
export function WebSearchTest({ configured }: { configured: boolean }) {
  const [state, dispatch] = useReducer(webSearchTestReducer, initialWebSearchTest);
  const { answer, failure, running } = state;

  async function runTest(e: FormEvent) {
    e.preventDefault();
    if (!canRunTest(state, configured)) return;
    dispatch({ type: 'running' });
    try {
      const response = await fetch(TEST_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(testBody(state)),
      });
      const body: unknown = await response.json().catch(() => null);
      const action = testResult(response.status, response.ok, body);
      if (action.type === 'failed') {
        reportFetchFailure('POST', TEST_URL, response.status, action.failure.message);
      }
      dispatch(action);
    } catch (error) {
      reportFetchFailure('POST', TEST_URL, 0, 'Could not reach the server', error);
      dispatch({
        type: 'failed',
        failure: {
          message: 'Could not reach the server',
          kind: null,
          endpoint: null,
          durationMs: null,
        },
      });
    }
  }

  return (
    <section
      aria-label="Test search"
      className="mt-6 border-t border-gray-200 pt-4 dark:border-gray-800"
    >
      <form onSubmit={(e) => void runTest(e)} className="space-y-2">
        <label htmlFor="ws-test-query" className={labelClass}>
          Test search
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="ws-test-query"
            value={state.query}
            onChange={(e) => dispatch({ type: 'edit', query: e.target.value })}
            placeholder="What is the weather in Chicago today?"
            disabled={!configured}
            className={`${inputClass} sm:flex-1`}
          />
          <Button type="submit" variant="secondary" disabled={!canRunTest(state, configured)}>
            {running ? 'Searching…' : 'Run test search'}
          </Button>
        </div>
        <p className={hintClass}>
          {configured
            ? 'Runs one search with the saved settings — the same request a web_search call sends — and shows what came back. Billed as a search.'
            : 'Save the connector first.'}
        </p>
      </form>

      {failure ? (
        <Notice tone="error" className="mt-3 space-y-1">
          <p className="font-medium">{failure.message}</p>
          {failureHint(failure.kind) ? <p>{failureHint(failure.kind)}</p> : null}
          {failure.endpoint ? (
            <p className="text-xs">
              Sent to <code className="font-mono break-all">{failure.endpoint}</code>
              {failure.durationMs !== null ? ` · failed after ${seconds(failure.durationMs)}` : ''}
            </p>
          ) : null}
        </Notice>
      ) : null}

      {answer ? (
        <div className="mt-3 space-y-3" aria-label="Test search result" role="region">
          <Notice tone={answerWarnings(answer).length === 0 ? 'success' : 'warning'}>
            <p className="font-medium">{answerSummary(answer)}</p>
            {answerWarnings(answer).map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            <p className="mt-1 text-xs">
              <code className="font-mono">{answer.model}</code> at{' '}
              <code className="font-mono break-all">{answer.endpoint}</code>
            </p>
          </Notice>
          {answer.text ? (
            <div className={`${insetClass()} whitespace-pre-wrap text-sm`}>{answer.text}</div>
          ) : null}
          {answer.queries.length > 0 ? (
            <div>
              <h4 className={labelClass}>Queries the model ran</h4>
              <ul className="list-disc pl-5 text-sm">
                {answer.queries.map((query, index) => (
                  <li key={`${index}-${query}`}>{query}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {answer.citations.length > 0 ? (
            <div>
              <h4 className={labelClass}>Citations</h4>
              <ul className="list-disc pl-5 text-sm">
                {answer.citations.map((citation) => (
                  <li key={citation.url}>
                    <a
                      href={citation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="break-all text-blue-700 underline dark:text-blue-300"
                    >
                      {citation.title ?? citation.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
