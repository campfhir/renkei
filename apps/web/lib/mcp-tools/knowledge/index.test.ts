/**
 * search_knowledge's contract: read-only, fails closed without a recorded
 * email (nothing can be verified → nothing disclosed), reports the
 * unconfigured knowledge layer plainly, and always surfaces the gate's
 * elided count — withheld results are counted, never silently dropped.
 */

jest.mock('@renkei/connector-atlassian', () => ({
  createJiraAccessVerifier: () => ({ provider: 'jira' }),
  createConfluenceAccessVerifier: () => ({ provider: 'confluence' }),
  JIRA_KNOWLEDGE_PROVIDER: 'jira',
  CONFLUENCE_KNOWLEDGE_PROVIDER: 'confluence',
}));
jest.mock('@renkei/provider-grants', () => ({
  readAtlassianMetadata: () => ({ cloudId: '', siteUrl: '' }),
  ATLASSIAN: 'atlassian',
  ATLASSIAN_CONFLUENCE: 'atlassian-confluence',
  MICROSOFT: 'microsoft',
}));
// No reachable database: every data-store method rejects.
jest.mock('@renkei/db', () => ({
  ...jest.requireActual('@renkei/db'),
  getDataStore: () =>
    new Proxy(
      {},
      {
        get: () =>
          new Proxy(
            {},
            {
              get: () => async () => {
                throw new Error('no data store in this suite');
              },
            }
          ),
      }
    ),
}));
jest.mock('@renkei/knowledge', () => ({
  resolveKnowledge: jest.fn(),
  resolveEmbeddingProvider: jest.fn(),
  searchKnowledge: jest.fn(),
  relevanceOf: (distance: number) => (distance < 0.4 ? 'good' : 'weak'),
  RELEVANCE_LABELS: {
    strong: 'Strong match',
    good: 'Good match',
    possible: 'Possible match',
    weak: 'Weak match',
  },
  titleOf: (metadata: Record<string, unknown>) =>
    ['subject', 'topic', 'title'].map((key) => metadata[key]).find((v) => typeof v === 'string') ??
    '',
  NOTE_KNOWLEDGE_PROVIDER: 'note',
  SHARE_KNOWLEDGE_PROVIDER: 'fileshare',
  createNoteAccessVerifier: () => ({ provider: 'note' }),
  noteRefId: (owner: string, id: string) => `${owner.toLowerCase()}/${id}`,
  ingestObjectChunks: jest.fn(),
  deleteObjectChunks: jest.fn(),
}));
// The sources this person has: search is kept to them.
const MEMBER_SCOPES = [{ provider: 'jira', values: ['ENG'] }];
jest.mock('@/lib/knowledge-sources', () => ({
  memberScopesFor: jest.fn(async () => MEMBER_SCOPES),
}));
jest.mock('@renkei/connector-config', () => ({
  readConnectorConfigCached: jest.fn(async () => ({ ok: true, val: null })),
}));
jest.mock('@renkei/crypto', () => ({
  parseEncryptionKey: jest.fn(() => ({ ok: true, val: Buffer.alloc(32) })),
  loadKeyring: jest.fn(() => ({ ok: true, val: Buffer.alloc(32) })),
}));

import type { McpServer } from '@modelcontextprotocol/server';
import { registerKnowledgeTools } from './index';
import type { MCPToolContext } from '../common';

const { resolveKnowledge: mockResolveEmbedder, searchKnowledge: mockSearch } = jest.requireMock<{
  resolveKnowledge: jest.Mock;
  searchKnowledge: jest.Mock;
}>('@renkei/knowledge');

interface Registered {
  config: { annotations?: { readOnlyHint?: boolean } };
  handler: (args: Record<string, unknown>) => Promise<{
    content: Array<{ type: string; text?: string }>;
    isError?: boolean;
  }>;
}

async function register(context: Partial<MCPToolContext>): Promise<Registered> {
  // registerKnowledgeTools now registers the note tools too; this suite is
  // about search_knowledge, so capture by name.
  let registered: Registered | null = null;
  const server = {
    registerTool: (name: string, config: Registered['config'], handler: Registered['handler']) => {
      if (name === 'search_knowledge') registered = { config, handler };
    },
  };
  // The stub covers exactly the slice of McpServer the module uses.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  await registerKnowledgeTools(server as unknown as McpServer, {
    accountId: 'account-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
    ...context,
  });
  if (!registered) throw new Error('search_knowledge was not registered');
  return registered;
}

beforeEach(() => {
  mockResolveEmbedder.mockReset();
  mockSearch.mockReset();
});

describe('registerKnowledgeTools', () => {
  it('registers search_knowledge as read-only', async () => {
    const { config } = await register({ userEmail: 'sam@example.com' });
    expect(config.annotations?.readOnlyHint).toBe(true);
  });

  it('fails closed when the caller has no recorded email', async () => {
    const { handler } = await register({ userEmail: undefined });
    const result = await handler({ query: 'quarterly report' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('no email on record');
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it('reports an unconfigured knowledge layer plainly', async () => {
    mockResolveEmbedder.mockResolvedValue(null);
    const { handler } = await register({ userEmail: 'sam@example.com' });
    const result = await handler({ query: 'quarterly report' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not configured');
  });

  it('returns hits and always reports the elided count', async () => {
    mockResolveEmbedder.mockResolvedValue({
      embedder: { embed: async () => ({ ok: true, val: [[0.1]] }) },
      maxDistance: null,
    });
    mockSearch.mockResolvedValue({
      ok: true,
      val: {
        hits: [
          {
            provider: 'webex',
            refId: 'room-1/msg-1',
            content: 'The Q4 revenue cycle report lives in the finance space.',
            metadata: {},
            distance: 0.1234567,
          },
        ],
        elided: 2,
        unverified: 0,
      },
    });
    const { handler } = await register({ userEmail: 'sam@example.com' });

    const result = await handler({ query: 'where is the Q4 report?', k: 3 });

    expect(result.isError).toBeUndefined();
    const text = result.content[0]?.text ?? '';
    expect(text).toContain('[webex:room-1/msg-1]');
    expect(text).toContain('distance 0.123');
    expect(text).toContain('Some matches were withheld: you do not have access at the source.');

    const searchArgs = mockSearch.mock.calls[0]?.[0];
    expect(searchArgs.userEmail).toBe('sam@example.com');
    expect(searchArgs.k).toBe(3);
    // Kept to the sources this person added.
    expect(searchArgs.memberScopes).toEqual(MEMBER_SCOPES);
  });

  it('counts weaker matches beside hits, and advises rephrasing only with none', async () => {
    mockResolveEmbedder.mockResolvedValue({
      embedder: { embed: async () => ({ ok: true, val: [[0.1]] }) },
      maxDistance: 0.5,
    });
    const hit = {
      provider: 'confluence',
      refId: '123#0001',
      content: 'The on-call rota is on the Ops page.',
      metadata: { title: 'On-call' },
      distance: 0.2,
      matched: 'both',
      words: 'all',
    };
    mockSearch.mockResolvedValueOnce({
      ok: true,
      val: { hits: [hit], elided: 0, unverified: 0, weak: 3 },
    });
    const { handler } = await register({ userEmail: 'sam@example.com' });

    const withHits = (await handler({ query: 'on-call rota' })).content[0]?.text ?? '';
    expect(withHits).toContain('3 weaker match(es) omitted');
    expect(withHits).not.toContain('Rephrase');

    mockSearch.mockResolvedValueOnce({
      ok: true,
      val: { hits: [], elided: 0, unverified: 0, weak: 3 },
    });
    const withoutHits = (await handler({ query: 'on-call rota' })).content[0]?.text ?? '';
    expect(withoutHits).toContain('No accessible results.');
    expect(withoutHits).toContain('3 weaker match(es) omitted');
    expect(withoutHits).toContain('Rephrase, quote an exact identifier');
  });

  it('says "no accessible results" when the gate clears nothing', async () => {
    mockResolveEmbedder.mockResolvedValue({
      embedder: { embed: async () => ({ ok: true, val: [[0.1]] }) },
      maxDistance: null,
    });
    mockSearch.mockResolvedValue({ ok: true, val: { hits: [], elided: 3, unverified: 0 } });
    const { handler } = await register({ userEmail: 'outsider@example.com' });

    const result = await handler({ query: 'secret plans' });

    const text = result.content[0]?.text ?? '';
    expect(text).toContain('No accessible results');
    expect(text).toContain('Some matches were withheld: you do not have access at the source.');
  });

  it('does not call a provider timeout a permission denial', async () => {
    // The two read identically in a result list, and only one of them is a
    // statement about the user's access. Telling a model "you do not have
    // access" because a source was slow is a false statement it will repeat.
    mockResolveEmbedder.mockResolvedValue({
      embedder: { embed: async () => ({ ok: true, val: [[0.1]] }) },
      maxDistance: null,
    });
    mockSearch.mockResolvedValue({ ok: true, val: { hits: [], elided: 2, unverified: 2 } });
    const { handler } = await register({ userEmail: 'sam@example.com' });

    const text = (await handler({ query: 'anything' })).content[0]?.text ?? '';
    expect(text).toContain('did not respond in time');
    expect(text).toContain('retrying');
    expect(text).not.toContain('do not have access');
  });

  it('surfaces a search failure as a tool error', async () => {
    mockResolveEmbedder.mockResolvedValue({
      embedder: { embed: async () => ({ ok: true, val: [[0.1]] }) },
      maxDistance: null,
    });
    mockSearch.mockResolvedValue({ ok: false, err: { type: 'EMBEDDING_FAILED' } });
    const { handler } = await register({ userEmail: 'sam@example.com' });

    const result = await handler({ query: 'anything' });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('embedding provider');
  });
});
