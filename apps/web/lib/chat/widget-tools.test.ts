/**
 * A card's confirm runs in the chat's own sandbox scratch space: a Mirth
 * import card names a file the chat's tools staged, and the token the
 * confirm call runs under has to carry the scope it was staged in
 * (sandbox-scope.ts), or the file is "no such staged file".
 */

const mintRunToken = jest.fn(async (_params: Record<string, unknown>) => 'token');

jest.mock('@renkei/mcp-client', () => ({
  HttpMcpClient: class {
    async initialize() {}
    async callTool() {
      return { content: [{ type: 'text', text: 'ok' }] };
    }
  },
  mintRunToken: (params: Record<string, unknown>) => mintRunToken(params),
  revokeRunToken: async () => {},
}));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({
  listAvailableTools: async () => [{ name: 'mirth_import_channel', appOnly: true }],
}));
jest.mock('./internal-origin', () => ({ internalMcpEndpoint: () => 'http://internal/mcp' }));
jest.mock('@renkei/db', () => ({
  getDataStore: () => ({ chatWidgetDecisions: { get: async () => null } }),
}));
jest.mock('./start-turn', () => ({}));
jest.mock('./messages', () => ({}));
jest.mock('./chat-keys', () => ({}));
jest.mock('./views', () => ({}));

import { confirmWidgetTool } from './widget-tools';

const confirm = (sandboxScope?: string) =>
  confirmWidgetTool({
    subject: 'subject-1',
    roles: [],
    name: 'mirth_import_channel',
    arguments: {},
    ...(sandboxScope ? { sandboxScope } : {}),
  });

describe('confirmWidgetTool', () => {
  beforeEach(() => mintRunToken.mockClear());

  it('runs the card tool under the chat’s sandbox scope', async () => {
    const outcome = await confirm('chat:c1');
    expect(outcome.ok).toBe(true);
    expect(mintRunToken.mock.calls[0]?.[0]).toMatchObject({ sandboxScope: 'chat:c1' });
  });

  it('puts no scope on the token when none is given', async () => {
    await confirm();
    expect(mintRunToken.mock.calls[0]?.[0]).not.toHaveProperty('sandboxScope');
  });
});
