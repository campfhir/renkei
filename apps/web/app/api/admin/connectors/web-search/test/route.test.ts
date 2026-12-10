/**
 * The web-search form's test-search route, on the memory store, with the
 * provider answered by a stubbed fetch: that it runs one search with the
 * stored configuration (switched off included), sends what a `web_search`
 * call sends, and reports the answer — or the failure and the endpoint it
 * went to. The panel's rules are
 * app/(app)/admin/connectors/forms/web-search-test.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));

import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { setConnectorConfig } from '@renkei/connector-config';
import { POST } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const BASE_URL = 'https://contoso.openai.azure.com/openai/v1';

const post = (body: unknown) =>
  POST(
    new NextRequest('http://test.local/api/admin/connectors/web-search/test', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

async function store(enabled: boolean, settings: Record<string, unknown> = {}) {
  const key = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!key.ok) throw new Error('no key');
  const written = await setConnectorConfig(
    'web-search',
    {
      enabled,
      settings: { baseUrl: BASE_URL, model: 'gpt-5.5', ...settings },
      secrets: { apiKey: 'sk-test' },
    },
    key.val
  );
  if (!written.ok) throw new Error('not stored');
}

const PROVIDER_ANSWER = {
  status: 'completed',
  output: [
    { type: 'web_search_call', action: { query: 'what does renkei mean' } },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'Renkei means coordination.',
          annotations: [
            { type: 'url_citation', url: 'https://example.org/renkei', title: 'Renkei' },
          ],
        },
      ],
    },
  ],
};

let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
  registerDataStore(createMemoryDataStore());
  mockCheckAccess.mockResolvedValue({ subject: 'operator', roles: ['renkei-operator'] });
  fetchSpy = jest.spyOn(global, 'fetch');
});

afterEach(() => {
  fetchSpy.mockRestore();
  resetDataStore();
});

describe('POST /api/admin/connectors/web-search/test', () => {
  it('runs one search with the stored configuration and reports what came back', async () => {
    await store(true);
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PROVIDER_ANSWER), { status: 200 }));

    const response = await post({ query: '  what does renkei mean  ' });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      ok: true,
      endpoint: `${BASE_URL}/responses`,
      model: 'gpt-5.5',
      enabled: true,
      result: {
        text: 'Renkei means coordination.',
        citations: [{ url: 'https://example.org/renkei', title: 'Renkei' }],
        queries: ['what does renkei mean'],
        searched: true,
        status: null,
      },
    });
    expect(typeof body.durationMs).toBe('number');
    expect(JSON.stringify(body)).not.toContain('sk-test');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${BASE_URL}/responses`);
    const sent = JSON.parse(String(init.body));
    expect(sent).toMatchObject({
      model: 'gpt-5.5',
      input: 'what does renkei mean',
      tools: [{ type: 'web_search' }],
    });
  });

  it('runs on a saved configuration that is switched off, and says so', async () => {
    await store(false);
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PROVIDER_ANSWER), { status: 200 }));
    const body = await (await post({ query: 'news' })).json();
    expect(body).toMatchObject({ ok: true, enabled: false });
  });

  it("a failed search answers 502 with the provider's message, its kind and the endpoint", async () => {
    await store(true);
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Access denied due to invalid key' } }), {
        status: 401,
      })
    );
    const response = await post({ query: 'news' });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: 'Web-search endpoint 401: Access denied due to invalid key',
      kind: 'auth',
      endpoint: `${BASE_URL}/responses`,
    });
  });

  it('an endpoint the server cannot reach is a network failure', async () => {
    await store(true);
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'));
    const response = await post({ query: 'news' });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ kind: 'network' });
  });

  it('nothing saved: refused before any search', async () => {
    const response = await post({ query: 'news' });
    expect(response.status).toBe(409);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an empty query is refused before any search', async () => {
    await store(true);
    expect((await post({ query: '   ' })).status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('only an operator may run it', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await post({ query: 'news' })).status).toBe(401);
  });
});
