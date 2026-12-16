import { iconSources, orgCredentialChange, parseServerPayload, slugFor } from './parse';

describe('parseServerPayload', () => {
  const valid = { name: 'Acme Docs', url: 'https://mcp.acme.test/mcp' };

  it('accepts a minimal server and defaults to OAuth over streamable HTTP', () => {
    const parsed = parseServerPayload(valid);
    expect('input' in parsed && parsed.input).toMatchObject({
      transport: 'streamable_http',
      authMode: 'oauth',
      enabled: true,
      context: '',
    });
  });

  it('derives the tool prefix from the name unless one is typed', () => {
    const parsed = parseServerPayload(valid);
    if (!('input' in parsed)) throw new Error('expected input');
    expect(slugFor(parsed.input)).toBe('acme_docs');
    const typed = parseServerPayload({ ...valid, slug: 'docs' });
    if (!('input' in typed)) throw new Error('expected input');
    expect(slugFor(typed.input)).toBe('docs');
  });

  it('refuses what cannot work', () => {
    expect('error' in parseServerPayload({ ...valid, name: '' })).toBe(true);
    expect('error' in parseServerPayload({ ...valid, url: 'http://mcp.acme.test' })).toBe(true);
    expect('error' in parseServerPayload({ ...valid, transport: 'websocket' })).toBe(true);
    expect('error' in parseServerPayload({ ...valid, slug: 'Bad Slug' })).toBe(true);
    expect('error' in parseServerPayload({ ...valid, context: 'x'.repeat(4001) })).toBe(true);
    expect('error' in parseServerPayload('nope')).toBe(true);
  });

  it('carries the admin context and the legacy transport through', () => {
    const parsed = parseServerPayload({
      ...valid,
      transport: 'sse',
      context: ' Claims and policies ',
    });
    expect('input' in parsed && parsed.input).toMatchObject({
      transport: 'sse',
      context: 'Claims and policies',
    });
  });
});

describe('a server on the organization credential', () => {
  const org = { name: 'Keeper Docs', url: 'https://keeper.test/mcp', authMode: 'org' };
  const input = (body: Record<string, unknown>) => {
    const parsed = parseServerPayload(body);
    if (!('input' in parsed)) throw new Error(`expected input, got ${parsed.error}`);
    return parsed.input;
  };

  it('takes a token, an API key in a named header, or a sign-in', () => {
    expect(input({ ...org, orgAuthKind: 'bearer', orgSecret: ' tok_1 ' })).toMatchObject({
      orgAuthKind: 'bearer',
      orgAuthHeader: null,
      orgSecret: 'tok_1',
    });
    expect(
      input({ ...org, orgAuthKind: 'header', orgAuthHeader: 'X-API-Key', orgSecret: 'k' })
    ).toMatchObject({ orgAuthKind: 'header', orgAuthHeader: 'X-API-Key', orgSecret: 'k' });
    // why: a sign-in's tokens come from the sign-in: a secret typed beside it
    // is not kept.
    expect(input({ ...org, orgAuthKind: 'oauth', orgSecret: 'ignored' })).toMatchObject({
      orgAuthKind: 'oauth',
      orgSecret: null,
    });
  });

  it('refuses a credential with no kind, a key with no usable header, and a secret of two lines', () => {
    expect('error' in parseServerPayload(org)).toBe(true);
    expect('error' in parseServerPayload({ ...org, orgAuthKind: 'header' })).toBe(true);
    expect(
      'error' in parseServerPayload({ ...org, orgAuthKind: 'header', orgAuthHeader: 'Host' })
    ).toBe(true);
    expect(
      'error' in parseServerPayload({ ...org, orgAuthKind: 'bearer', orgSecret: 'a\nb' })
    ).toBe(true);
  });

  it('drops the credential fields of a server that signs each person in or is open', () => {
    expect(
      input({ ...org, authMode: 'none', orgAuthKind: 'bearer', orgSecret: 'tok' })
    ).toMatchObject({ orgAuthKind: null, orgAuthHeader: null, orgSecret: null });
  });

  const stored = {
    url: 'https://keeper.test/mcp',
    authMode: 'org' as const,
    orgAuthKind: 'bearer' as const,
    clientId: null,
    scopes: null,
  };

  it('keeps the stored credential when nothing about it changed', () => {
    expect(orgCredentialChange(stored, input({ ...org, orgAuthKind: 'bearer' }))).toEqual({
      kind: 'keep',
    });
    // invariant: a new name for the header the key goes in is still the same
    // key.
    expect(
      orgCredentialChange(
        { ...stored, orgAuthKind: 'header' },
        input({ ...org, orgAuthKind: 'header', orgAuthHeader: 'X-Other' })
      )
    ).toEqual({ kind: 'keep' });
  });

  it('seals a newly typed token over whatever was there', () => {
    expect(
      orgCredentialChange(stored, input({ ...org, orgAuthKind: 'bearer', orgSecret: 'new' }))
    ).toEqual({ kind: 'seal', secret: 'new' });
    expect(
      orgCredentialChange(null, input({ ...org, orgAuthKind: 'bearer', orgSecret: 'first' }))
    ).toEqual({ kind: 'seal', secret: 'first' });
  });

  it('removes the credential when asked, when the server moves, and when its kind or mode changes', () => {
    const clear = { kind: 'clear' };
    expect(
      orgCredentialChange(
        stored,
        input({ ...org, orgAuthKind: 'bearer', clearOrgCredential: true })
      )
    ).toEqual(clear);
    expect(
      orgCredentialChange(
        stored,
        input({ ...org, url: 'https://elsewhere.test/mcp', orgAuthKind: 'bearer' })
      )
    ).toEqual(clear);
    expect(
      orgCredentialChange(stored, input({ ...org, orgAuthKind: 'header', orgAuthHeader: 'X-K' }))
    ).toEqual(clear);
    expect(orgCredentialChange(stored, input({ ...org, authMode: 'oauth' }))).toEqual(clear);
  });

  it('ends an organization sign-in when the OAuth client it was made with changes', () => {
    const signedIn = { ...stored, orgAuthKind: 'oauth' as const, clientId: 'old' };
    expect(
      orgCredentialChange(signedIn, input({ ...org, orgAuthKind: 'oauth', clientId: 'new' }))
    ).toEqual({ kind: 'clear' });
    expect(
      orgCredentialChange(signedIn, input({ ...org, orgAuthKind: 'oauth', clientId: 'old' }))
    ).toEqual({ kind: 'keep' });
  });

  it('drops the token kept for client credentials when the client or its scopes change', () => {
    const client = { ...stored, orgAuthKind: 'client' as const, clientId: 'renkei' };
    const same = { ...org, orgAuthKind: 'client', clientId: 'renkei' };
    expect(orgCredentialChange(client, input(same))).toEqual({ kind: 'keep' });
    expect(orgCredentialChange(client, input({ ...same, clientSecret: 'rotated' }))).toEqual({
      kind: 'clear',
    });
    expect(orgCredentialChange(client, input({ ...same, scopes: 'claims.read' }))).toEqual({
      kind: 'clear',
    });
  });

  it('takes client credentials as a kind, and never a typed token with them', () => {
    expect(
      input({ ...org, orgAuthKind: 'client', clientId: 'renkei', orgSecret: 'ignored' })
    ).toMatchObject({ orgAuthKind: 'client', clientId: 'renkei', orgSecret: null });
  });
});

describe("a server's picture", () => {
  const valid = { name: 'Keeper Docs', url: 'https://keeper.test/mcp' };

  it('takes an https address and refuses any other', () => {
    const parsed = parseServerPayload({ ...valid, iconUrl: 'https://keeper.test/logo.svg' });
    expect('input' in parsed && parsed.input.iconUrl).toBe('https://keeper.test/logo.svg');
    expect('error' in parseServerPayload({ ...valid, iconUrl: 'http://keeper.test/a.png' })).toBe(
      true
    );
    const none = parseServerPayload(valid);
    expect('input' in none && none.input.iconUrl).toBeNull();
  });

  it('tries the picture kept elsewhere first, then the uploaded one', () => {
    const updatedAt = new Date(1_700_000_000_000);
    const base = { slug: 'keeper', updatedAt };
    expect(
      iconSources({ ...base, iconUrl: 'https://keeper.test/logo.svg', hasIcon: true })
    ).toEqual([
      'https://keeper.test/logo.svg',
      '/api/mcp-servers/icon/keeper?uploaded=1&v=1700000000000',
    ]);
    expect(iconSources({ ...base, iconUrl: null, hasIcon: true })).toEqual([
      '/api/mcp-servers/icon/keeper?uploaded=1&v=1700000000000',
    ]);
    expect(iconSources({ ...base, iconUrl: null, hasIcon: false })).toEqual([]);
  });
});
