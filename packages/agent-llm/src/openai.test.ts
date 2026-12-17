/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The OpenAI-spec adapter's promises: contract blocks translate to the
 * chat-completions dialect and back (tool_use ↔ tool_calls, tool_result ↔
 * role:'tool'), Azure's base-URL/deployment shape works, and HTTP statuses
 * land in the same error taxonomy the engine keys its behavior on.
 */

import { OpenAiProvider } from './openai';
import type { LlmRequest } from './contract';

const fetchSpy = jest.fn();
global.fetch = fetchSpy as unknown as typeof fetch;

const provider = new OpenAiProvider({ apiKey: 'sk-test', model: 'gpt-5' });

const request: LlmRequest = {
  system: 'You are executing one step.',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Do the thing.' }] }],
  tools: [
    {
      name: 'finish_step',
      description: 'Declare the outcome.',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
  toolChoice: 'any',
  maxTokens: 1024,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const okBody = {
  choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};

beforeEach(() => {
  fetchSpy.mockReset();
});

describe('OpenAiProvider.complete', () => {
  it('sends the chat-completions shape with both auth headers', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await provider.complete(request);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = init.headers as Record<string, string>;
    // Bearer for OpenAI, api-key for Azure — each side ignores the other's.
    expect(headers.authorization).toBe('Bearer sk-test');
    expect(headers['api-key']).toBe('sk-test');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('gpt-5');
    expect(body.max_completion_tokens).toBe(1024);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'You are executing one step.' });
    expect(body.tools[0]).toEqual({
      type: 'function',
      function: {
        name: 'finish_step',
        description: 'Declare the outcome.',
        parameters: { type: 'object', properties: {} },
      },
    });
    expect(body.tool_choice).toBe('required');
  });

  it('sends tool_choice none when the model may only answer', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await provider.complete({ ...request, toolChoice: 'none' });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.tool_choice).toBe('none');
    expect(body.tools).toHaveLength(request.tools.length);
  });

  it('caps the tools array at 128 — the dialect rejects a longer one', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    const manyTools: LlmRequest = {
      ...request,
      tools: Array.from({ length: 158 }, (_, i) => ({
        name: `tool_${i}`,
        description: 'One of many.',
        inputSchema: { type: 'object', properties: {} },
      })),
    };
    await provider.complete(manyTools);
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.tools).toHaveLength(128);
    expect(body.tools[0].function.name).toBe('tool_0');
    expect(body.tools[127].function.name).toBe('tool_127');
  });

  it('tolerates a pasted full endpoint as the base URL', async () => {
    const pasted = new OpenAiProvider({
      apiKey: 'azure-key',
      model: 'Kimi-K2.6',
      baseUrl: 'https://myresource.openai.azure.com/openai/v1/chat/completions',
    });
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await pasted.complete(request);
    expect((fetchSpy.mock.calls[0] as [string])[0]).toBe(
      'https://myresource.openai.azure.com/openai/v1/chat/completions'
    );
  });

  it('targets an Azure AI Foundry base URL with the deployment as model', async () => {
    const azure = new OpenAiProvider({
      apiKey: 'azure-key',
      model: 'my-gpt5-deployment',
      baseUrl: 'https://myresource.openai.azure.com/openai/v1/',
    });
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await azure.complete(request);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://myresource.openai.azure.com/openai/v1/chat/completions');
    expect(JSON.parse(String(init.body)).model).toBe('my-gpt5-deployment');
  });

  it('falls back to max_tokens when the endpoint rejects max_completion_tokens', async () => {
    // Foundry's open-weights deployments (Kimi et al.) only know the older
    // parameter name; the endpoint's 400 names the rejected field.
    const kimi = new OpenAiProvider({
      apiKey: 'azure-key',
      model: 'Kimi-K2.6',
      baseUrl: 'https://myresource.openai.azure.com/openai/v1',
    });
    fetchSpy
      .mockResolvedValueOnce(
        jsonResponse(400, {
          error: { message: "Unsupported parameter: 'max_completion_tokens'" },
        })
      )
      .mockResolvedValue(jsonResponse(200, okBody));

    const result = await kimi.complete(request);
    if (!result.ok) throw new Error('expected ok after fallback');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const first = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    const second = JSON.parse(String((fetchSpy.mock.calls[1] as [string, RequestInit])[1].body));
    expect(first.max_completion_tokens).toBe(1024);
    expect(first.max_tokens).toBeUndefined();
    expect(second.max_tokens).toBe(1024);
    expect(second.max_completion_tokens).toBeUndefined();

    // The lesson sticks: the next call goes straight to max_tokens.
    await kimi.complete(request);
    const third = JSON.parse(String((fetchSpy.mock.calls[2] as [string, RequestInit])[1].body));
    expect(third.max_tokens).toBe(1024);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 400 that is not about the token parameter', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(400, { error: { message: 'bad schema' } }));
    const result = await provider.complete(request);
    if (result.ok) throw new Error('expected error');
    expect(result.err.type).toBe('invalid_request');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('attaches the exact request — url, headers, and body — as cause on a rejection', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(400, { error: { message: 'bad schema' } }));
    const result = await provider.complete(request);
    if (result.ok) throw new Error('expected error');
    const cause: {
      summary?: unknown;
      url?: unknown;
      headers?: { authorization?: unknown; 'api-key'?: unknown };
      request?: { model?: unknown; messages?: unknown };
    } = typeof result.err.cause === 'object' && result.err.cause !== null ? result.err.cause : {};
    expect(typeof cause.summary).toBe('string');
    expect(cause.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(cause.headers?.authorization).toBe('Bearer sk-test');
    expect(cause.headers?.['api-key']).toBe('sk-test');
    expect(cause.request?.model).toBe('gpt-5');
    expect(Array.isArray(cause.request?.messages)).toBe(true);
  });

  it('attaches cause.request on a network failure too', async () => {
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'));
    const result = await provider.complete(request);
    if (result.ok) throw new Error('expected error');
    expect(result.err.type).toBe('network');
    const cause: { url?: unknown; request?: { model?: unknown } } =
      typeof result.err.cause === 'object' && result.err.cause !== null ? result.err.cause : {};
    expect(cause.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(cause.request?.model).toBe('gpt-5');
  });

  it('sends reasoning_effort when configured', async () => {
    const reasoning = new OpenAiProvider({
      apiKey: 'sk-test',
      model: 'gpt-5.4',
      reasoningEffort: 'medium',
    });
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await reasoning.complete(request);
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.reasoning_effort).toBe('medium');
  });

  it('sends Bearer alone on an Azure host — a pile of headers fails Azure\'s gateway', async () => {
    const azure = new OpenAiProvider({
      apiKey: 'azure-key',
      model: 'gpt-6-astra-1',
      baseUrl: 'https://myresource.services.ai.azure.com/openai/v1',
    });
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await azure.complete(request);
    const headers = (fetchSpy.mock.calls[0] as [string, RequestInit])[1].headers as Record<
      string,
      string
    >;
    expect(headers.authorization).toBe('Bearer azure-key');
    expect(headers['api-key']).toBeUndefined();
  });

  it('appends api-version when configured — the Azure route-versioning shape', async () => {
    const versioned = new OpenAiProvider({
      apiKey: 'azure-key',
      model: 'my-deployment',
      baseUrl: 'https://myresource.services.ai.azure.com/models',
      apiVersion: '2024-05-01-preview',
    });
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await versioned.complete(request);
    expect((fetchSpy.mock.calls[0] as [string])[0]).toBe(
      'https://myresource.services.ai.azure.com/models/chat/completions?api-version=2024-05-01-preview'
    );
  });

  it('translates assistant tool_use and user tool_result onto the wire', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await provider.complete({
      ...request,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Find it.' }] },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Calling now.' },
            { type: 'tool_use', id: 'call_1', name: 'jira_get_issue', input: { issueKey: 'P-1' } },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', toolUseId: 'call_1', content: 'found it' }],
        },
      ],
    });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.messages[2]).toEqual({
      role: 'assistant',
      content: 'Calling now.',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'jira_get_issue', arguments: '{"issueKey":"P-1"}' },
        },
      ],
    });
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'found it' });
  });

  it('sends images as data-URL parts and degrades documents to a placeholder', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(200, okBody));
    await provider.complete({
      ...request,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', mediaType: 'image/png', dataBase64: 'REVG' },
            {
              type: 'document',
              mediaType: 'application/pdf',
              dataBase64: 'QUJD',
              title: 'report.pdf',
            },
          ],
        },
      ],
    });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    const [imageMessage, placeholderMessage] = body.messages.slice(-2);
    expect(imageMessage).toEqual({
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,REVG' } }],
    });
    // No PDF part exists in this dialect — a visible placeholder, never
    // base64 smuggled as text.
    expect(placeholderMessage.role).toBe('user');
    expect(placeholderMessage.content).toContain('report.pdf');
    expect(placeholderMessage.content).toContain('cannot be displayed');
    expect(placeholderMessage.content).not.toContain('QUJD');
  });

  it('parses tool_calls responses back into tool_use blocks', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse(200, {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_9',
                  type: 'function',
                  function: { name: 'finish_step', arguments: '{"outcome":"success"}' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 42 },
      })
    );
    const result = await provider.complete(request);
    if (!result.ok) throw new Error('expected ok');
    expect(result.val.stopReason).toBe('tool_use');
    expect(result.val.content).toEqual([
      { type: 'tool_use', id: 'call_9', name: 'finish_step', input: { outcome: 'success' } },
    ]);
    expect(result.val.usage).toEqual({ inputTokens: 100, outputTokens: 42 });
  });

  it('treats broken tool-call JSON as an empty-args call, not a crash', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse(200, {
        choices: [
          {
            message: {
              tool_calls: [
                {
                  id: 'call_x',
                  type: 'function',
                  function: { name: 'finish_step', arguments: '{oops' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      })
    );
    const result = await provider.complete(request);
    if (!result.ok) throw new Error('expected ok');
    expect(result.val.content).toEqual([
      { type: 'tool_use', id: 'call_x', name: 'finish_step', input: {} },
    ]);
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [429, 'rate_limit'],
    [400, 'invalid_request'],
    // Azure's "no such deployment" — retrying can never fix it.
    [404, 'invalid_request'],
    [503, 'overloaded'],
    [500, 'provider_error'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    fetchSpy.mockResolvedValue(jsonResponse(status, { error: { message: 'nope' } }));
    const result = await provider.complete(request);
    if (result.ok) throw new Error('expected error');
    expect(result.err.type).toBe(kind);
  });

  it('maps an aborted request to timeout and a refused one to network', async () => {
    const timeoutError = new Error('timed out');
    timeoutError.name = 'TimeoutError';
    fetchSpy.mockRejectedValueOnce(timeoutError);
    const timedOut = await provider.complete(request);
    if (timedOut.ok) throw new Error('expected error');
    expect(timedOut.err.type).toBe('timeout');

    fetchSpy.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const refused = await provider.complete(request);
    if (refused.ok) throw new Error('expected error');
    expect(refused.err.type).toBe('network');
  });
});
