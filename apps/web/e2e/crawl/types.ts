import { expect, type APIRequestContext } from '@playwright/test';
import type { Person } from '../support/person';

export interface CrawlStage {
  person: Person;
  /**
   * invariant: carries the person's cookie, so the routes answer it as they
   * would their browser.
   */
  api: APIRequestContext;
  /**
   * invariant: carries no cookie, for acting as somebody else
   * (`person.headers`, or another person's).
   */
  request: APIRequestContext;
  /**
   * invariant: unique to this test; put it in the name of anything
   * organization-wide.
   */
  tag: string;
  cleanup(undo: () => Promise<void>): void;
}

/**
 * why: `expectText` names something only the staged data puts on screen, so a
 * page that rendered without reading its rows fails even if it reached for
 * nothing. A page whose data only a background process or a vendor produces
 * names its empty state instead.
 */
export interface CrawlPage {
  /**
   * invariant: the test's name, and the URL unless `stage` answers one (a page
   * with ids in it).
   */
  path: string;

  stage?: (stage: CrawlStage) => Promise<string | void>;

  expectText?: string | RegExp;
}

export async function send(
  api: APIRequestContext,
  method: 'post' | 'put' | 'patch',
  url: string,
  data: unknown
): Promise<Record<string, unknown>> {
  const response = await api[method](url, { data });
  const text = await response.text();
  expect(response.ok(), `${method.toUpperCase()} ${url}: ${text}`).toBe(true);
  const body: unknown = text ? JSON.parse(text) : {};
  return typeof body === 'object' && body !== null ? { ...body } : {};
}

export function field(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string') throw new Error(`expected "${key}" in ${JSON.stringify(body)}`);
  return value;
}

export async function remove(api: APIRequestContext, url: string): Promise<void> {
  const response = await api.delete(url);
  expect(response.ok(), `DELETE ${url}: ${await response.text()}`).toBe(true);
}

export async function agentOf(
  api: APIRequestContext,
  name: string,
  extra: Record<string, unknown> = {}
): Promise<string> {
  const created = await send(api, 'post', '/api/agents', {
    name,
    instructions: 'Crawl instructions line.',
    tools: [],
    triggers: [{ draft: { kind: 'api', inputs: [] }, enabled: true }],
    enabled: true,
    ...extra,
  });
  return field(created, 'agentId');
}
