import {
  checkIconUrl,
  iconTypeOf,
  isUsableKeyHeader,
  isUsableSecret,
  mcpIconSources,
  parseOrgTokens,
  readyWithoutSignIn,
  type McpReadiness,
  serializeOrgTokens,
  takenUp,
  authServerMetadataUrls,
  checkServerUrl,
  isValidSlug,
  mcpProvider,
  namespacedToolName,
  parseAuthServerMetadata,
  MAX_TOOL_DESCRIPTION_CHARS,
  parseListedTool,
  parseStoredTool,
  parseStoredTools,
  protectedResourceMetadataUrls,
  resourceMetadataFromChallenge,
  serverIdOfProvider,
  slugify,
  splitNamespacedToolName,
  tokenClientAuth,
} from './pure';

/** A server as readiness reads it: nothing in place unless said. */
function setUp(overrides: Partial<McpReadiness> & Pick<McpReadiness, 'authMode'>): McpReadiness {
  return {
    orgAuthKind: null,
    hasOrgCredential: false,
    clientId: null,
    hasClientSecret: false,
    oauth: null,
    ...overrides,
  };
}

describe('names', () => {
  it('slugifies display names into tool-safe slugs', () => {
    expect(slugify('Acme Docs (Prod)!')).toBe('acme_docs_prod');
    expect(isValidSlug(slugify('Acme Docs'))).toBe(true);
    expect(isValidSlug('1abc')).toBe(false);
    expect(isValidSlug('a__b')).toBe(false);
  });

  it('trims underscores from both ends, and stays fast on a long run of them', () => {
    expect(slugify('__Acme  Docs__')).toBe('acme_docs');
    expect(slugify('a' + '_'.repeat(200_000) + '!')).toBe('a');
    expect(slugify('!!!')).toBe('');
  });

  it('namespaces and splits tool names, within the 64 character limit', () => {
    expect(namespacedToolName('acme', 'search docs')).toBe('acme__search_docs');
    expect(namespacedToolName('acme', 'x'.repeat(100)).length).toBe(64);
    expect(splitNamespacedToolName('acme__search')).toEqual({ slug: 'acme', tool: 'search' });
    expect(splitNamespacedToolName('plain')).toBeNull();
  });

  it('round-trips a server id through its grant provider', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(serverIdOfProvider(mcpProvider(id))).toBe(id);
    expect(serverIdOfProvider('github')).toBeNull();
    expect(serverIdOfProvider('mcp:not-an-id')).toBeNull();
  });
});

describe('checkServerUrl', () => {
  it('requires https, allows loopback http, refuses credentials', () => {
    expect(checkServerUrl('https://mcp.example.com/mcp').ok).toBe(true);
    expect(checkServerUrl('http://localhost:3000/mcp').ok).toBe(true);
    expect(checkServerUrl('http://mcp.example.com/mcp').ok).toBe(false);
    expect(checkServerUrl('https://u:p@mcp.example.com').ok).toBe(false);
    expect(checkServerUrl('nonsense').ok).toBe(false);
  });
});

describe('discovery', () => {
  it('reads the resource metadata URL from a challenge', () => {
    expect(
      resourceMetadataFromChallenge(
        'Bearer realm="x", resource_metadata="https://a.example/.well-known/oauth-protected-resource"'
      )
    ).toBe('https://a.example/.well-known/oauth-protected-resource');
    expect(resourceMetadataFromChallenge(null)).toBeNull();
  });

  it('lists well-known locations path-aware first', () => {
    expect(protectedResourceMetadataUrls('https://a.example/mcp')).toEqual([
      'https://a.example/.well-known/oauth-protected-resource/mcp',
      'https://a.example/.well-known/oauth-protected-resource',
    ]);
    expect(authServerMetadataUrls('https://auth.example/tenant1')[0]).toBe(
      'https://auth.example/.well-known/oauth-authorization-server/tenant1'
    );
  });

  it('parses authorization server metadata and refuses an incomplete one', () => {
    const parsed = parseAuthServerMetadata(
      {
        issuer: 'https://auth.example',
        authorization_endpoint: 'https://auth.example/a',
        token_endpoint: 'https://auth.example/t',
        registration_endpoint: 'https://auth.example/r',
        token_endpoint_auth_methods_supported: ['client_secret_post'],
      },
      'https://auth.example'
    );
    expect(parsed?.registrationEndpoint).toBe('https://auth.example/r');
    expect(parseAuthServerMetadata({ issuer: 'x' }, 'x')).toBeNull();
  });

  it('picks how to authenticate to the token endpoint', () => {
    expect(tokenClientAuth([], false)).toBe('none');
    expect(tokenClientAuth([], true)).toBe('basic');
    expect(tokenClientAuth(['client_secret_post'], true)).toBe('body');
  });
});

describe('tool descriptions are bounded', () => {
  it('clips a description a server wrote past the cap, listed or cached', () => {
    const long = 'x'.repeat(MAX_TOOL_DESCRIPTION_CHARS * 3);
    expect(parseListedTool({ name: 'a', description: long })?.description).toHaveLength(
      MAX_TOOL_DESCRIPTION_CHARS
    );
    expect(parseStoredTool({ name: 'a', description: long })?.description).toHaveLength(
      MAX_TOOL_DESCRIPTION_CHARS
    );
  });
});

describe('parseListedTool', () => {
  it('treats only an explicit readOnlyHint as a read', () => {
    expect(parseListedTool({ name: 'a', annotations: { readOnlyHint: true } })?.readOnly).toBe(
      true
    );
    expect(parseListedTool({ name: 'a' })?.readOnly).toBe(false);
    expect(parseListedTool({ nope: 1 })).toBeNull();
  });
});

describe('parseStoredTools', () => {
  it('round-trips what the cache stores, keeping a read a read', () => {
    const listed = parseListedTool({
      name: 'a',
      description: 'd',
      inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
      annotations: { readOnlyHint: true },
    });
    if (!listed) throw new Error('expected a tool');
    const stored: unknown = JSON.parse(
      JSON.stringify([listed, { ...listed, name: 'b', readOnly: false }])
    );
    expect(parseStoredTools(stored)).toEqual([listed, { ...listed, name: 'b', readOnly: false }]);
  });

  it('drops what is not a tool and treats a missing hint as an act', () => {
    expect(parseStoredTools('nope')).toEqual([]);
    expect(parseStoredTools([{ nope: 1 }, { name: 'x' }])).toEqual([
      { name: 'x', description: '', inputSchema: { type: 'object' }, readOnly: false },
    ]);
  });
});

describe("the organization's credential", () => {
  it('takes an API key in a header of its own, never one the request needs', () => {
    expect(isUsableKeyHeader('X-API-Key')).toBe(true);
    expect(isUsableKeyHeader('Authorization')).toBe(true);
    expect(isUsableKeyHeader('Host')).toBe(false);
    expect(isUsableKeyHeader('cookie')).toBe(false);
    expect(isUsableKeyHeader('Proxy-Authorization')).toBe(false);
    expect(isUsableKeyHeader('bad header')).toBe(false);
    expect(isUsableKeyHeader('')).toBe(false);
  });

  it('refuses a secret that could not sit on one header line', () => {
    expect(isUsableSecret('sk-live_123')).toBe(true);
    expect(isUsableSecret('ApiKey abc def')).toBe(true);
    expect(isUsableSecret('two\nlines')).toBe(false);
    expect(isUsableSecret(' leading')).toBe(false);
    expect(isUsableSecret('')).toBe(false);
  });

  it('round-trips the tokens of an organization sign-in, and reads anything else as none', () => {
    const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 1700000000000 };
    expect(parseOrgTokens(serializeOrgTokens(tokens))).toEqual(tokens);
    expect(parseOrgTokens('{"accessToken":"a"}')).toEqual({
      accessToken: 'a',
      refreshToken: '',
      expiresAt: 0,
    });
    expect(parseOrgTokens('a plain key')).toBeNull();
    expect(parseOrgTokens('{"refreshToken":"r"}')).toBeNull();
  });

  it('is ready for everybody when open, or once the organization credential is stored', () => {
    expect(readyWithoutSignIn(setUp({ authMode: 'none' }))).toBe(true);
    expect(readyWithoutSignIn(setUp({ authMode: 'org', hasOrgCredential: true }))).toBe(true);
    expect(readyWithoutSignIn(setUp({ authMode: 'org' }))).toBe(false);
    expect(readyWithoutSignIn(setUp({ authMode: 'oauth', hasOrgCredential: true }))).toBe(false);
  });

  it('is ready on client credentials once the client, its secret and the token endpoint are there', () => {
    const client = setUp({
      authMode: 'org',
      orgAuthKind: 'client',
      clientId: 'renkei',
      hasClientSecret: true,
      oauth: { tokenEndpoint: 'https://auth.example/token' },
    });
    // No token is kept ahead of time: it is asked for when first needed.
    expect(readyWithoutSignIn(client)).toBe(true);
    expect(readyWithoutSignIn({ ...client, clientId: null })).toBe(false);
    expect(readyWithoutSignIn({ ...client, hasClientSecret: false })).toBe(false);
    expect(readyWithoutSignIn({ ...client, oauth: null })).toBe(false);
  });
});

describe('taking a server up', () => {
  const server = { ...setUp({ authMode: 'none' }), id: 'id-1', slug: 'keeper' };
  const nothing = new Set<string>();

  it('takes signing in for a server that signs each person in, added or not', () => {
    const personal = { ...server, authMode: 'oauth' as const };
    expect(takenUp(personal, new Set(['id-1']), nothing)).toBe(true);
    expect(takenUp(personal, nothing, new Set(['mcp-keeper']))).toBe(false);
  });

  it('takes adding it for an open server', () => {
    const open = { ...server, authMode: 'none' as const };
    expect(takenUp(open, nothing, new Set(['mcp-keeper']))).toBe(true);
    expect(takenUp(open, nothing, new Set(['mcp-other']))).toBe(false);
    expect(takenUp(open, nothing, nothing)).toBe(false);
  });

  it('takes adding it for a server on the organization credential, once that is stored', () => {
    const shared = { ...server, authMode: 'org' as const };
    expect(takenUp(shared, nothing, new Set(['mcp-keeper']))).toBe(false);
    expect(takenUp({ ...shared, hasOrgCredential: true }, nothing, new Set(['mcp-keeper']))).toBe(
      true
    );
    expect(takenUp({ ...shared, hasOrgCredential: true }, nothing, nothing)).toBe(false);
  });
});

describe("a server's picture", () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  const text = (value: string) => new TextEncoder().encode(value);

  it('knows a picture by its own bytes', () => {
    expect(iconTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(iconTypeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(iconTypeOf(text('GIF89a...'))).toBe('image/gif');
    expect(iconTypeOf(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(iconTypeOf(text('\0\0\0 ftypavif'))).toBe('image/avif');
    expect(iconTypeOf(bytes(0, 0, 1, 0, 1, 0))).toBe('image/x-icon');
    expect(iconTypeOf(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml');
    expect(
      iconTypeOf(
        text('\ufeff<?xml version="1.0"?><!-- a --><!-- b -->\n<!DOCTYPE svg>\n<SVG>')
      )
    ).toBe('image/svg+xml');
    expect(iconTypeOf(text('<?xml version="1.0"?>\n<!-- mark -->\n<svg viewBox="0 0 1 1">'))).toBe(
      'image/svg+xml'
    );
  });

  it('refuses what is not a picture, whatever it is called', () => {
    expect(iconTypeOf(text('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(iconTypeOf(text('<!-- <svg> never closed'))).toBeNull();
    expect(iconTypeOf(text('<!--'.repeat(400) + '-->'.repeat(100)))).toBeNull();
    expect(iconTypeOf(text('%PDF-1.7'))).toBeNull();
    expect(iconTypeOf(bytes())).toBeNull();
  });

  it('takes an https address for a picture kept elsewhere, and nothing as none', () => {
    expect(checkIconUrl('  ')).toEqual({ ok: true, url: null });
    expect(checkIconUrl('https://cdn.example.com/keeper.png')).toEqual({
      ok: true,
      url: 'https://cdn.example.com/keeper.png',
    });
    expect(checkIconUrl('http://cdn.example.com/keeper.png').ok).toBe(false);
    expect(checkIconUrl('https://user:pw@cdn.example.com/a.png').ok).toBe(false);
    expect(checkIconUrl('data:image/png;base64,AAAA').ok).toBe(false);
    expect(checkIconUrl('not a url').ok).toBe(false);
  });

  it('names where a picture is served, for anything that knows only the capability key', () => {
    expect(mcpIconSources('mcp-keeper_docs')).toEqual([
      '/api/mcp-servers/icon/keeper_docs',
      '/api/mcp-servers/icon/keeper_docs?uploaded=1',
    ]);
    expect(mcpIconSources('jira')).toEqual([]);
  });
});
