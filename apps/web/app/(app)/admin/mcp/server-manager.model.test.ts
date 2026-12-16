import {
  canSave,
  checkAfterSave,
  checkText,
  clientSettings,
  iconProblem,
  iconStep,
  init,
  isChecking,
  MAX_ICON_BYTES,
  orgSecretLabel,
  orgSignIn,
  reducer,
  rowBadges,
  saveRequest,
  type Draft,
  type ServerManagerAction,
  type ServerManagerState,
  type ServerRow,
} from './server-manager.model';

function row(overrides: Partial<ServerRow> = {}): ServerRow {
  const server = {
    id: 'srv-1',
    slug: 'keeper',
    name: 'Keeper Docs',
    url: 'https://keeper.example.test/mcp',
    transport: 'streamable_http' as const,
    authMode: 'oauth' as const,
    context: 'Policies.',
    scopes: null,
    clientId: null,
    hasClientSecret: false,
    enabled: true,
    iconUrl: null,
    hasIcon: false,
    iconSources: [],
    orgAuthKind: null,
    orgAuthHeader: null,
    hasOrgCredential: false,
    discovered: true,
    issuer: 'https://login.example.test',
    supportsRegistration: true,
    ...overrides,
  };
  // invariant: `ready` is reckoned the way the server reckons it, unless a test
  // says otherwise.
  const ready =
    server.authMode !== 'org' ||
    (server.orgAuthKind === 'client'
      ? Boolean(server.clientId) && server.hasClientSecret && server.discovered
      : server.hasOrgCredential);
  return { ready, ...server, ...overrides };
}

const fold = (...actions: ServerManagerAction[]): ServerManagerState =>
  actions.reduce(reducer, init());

const typed = (patch: Partial<Draft>): ServerManagerAction => ({ type: 'draftChanged', patch });

const named = typed({ name: 'Keeper Docs', url: 'https://keeper.example.test/mcp' });

function draftOf(state: ServerManagerState): Draft {
  if (!state.draft) throw new Error('the form is closed');
  return state.draft;
}

describe('the MCP server form: opening and closing', () => {
  it('a new server starts as one each person signs in to, offered to people', () => {
    const draft = draftOf(fold({ type: 'addPressed' }));
    expect(draft).toMatchObject({ id: null, authMode: 'oauth', enabled: true, iconUrl: '' });
  });

  it('editing starts from the server, with no secret in the form', () => {
    const draft = draftOf(
      fold({
        type: 'editPressed',
        server: row({
          authMode: 'org',
          orgAuthKind: 'header',
          orgAuthHeader: 'X-API-Key',
          hasOrgCredential: true,
          iconUrl: 'https://example.test/logo.svg',
        }),
      })
    );
    expect(draft).toMatchObject({
      id: 'srv-1',
      authMode: 'org',
      orgAuthKind: 'header',
      orgAuthHeader: 'X-API-Key',
      orgSecret: '',
      storedOrgKind: 'header',
      iconUrl: 'https://example.test/logo.svg',
    });
  });

  it('Cancel closes the form and forgets the last error', () => {
    const state = fold(
      { type: 'addPressed' },
      { type: 'saveFailed', error: 'nope' },
      {
        type: 'cancelled',
      }
    );
    expect(state).toMatchObject({ draft: null, error: null });
  });

  it('a refused save keeps the form as typed and shows why', () => {
    const state = fold(
      { type: 'addPressed' },
      named,
      { type: 'saveStarted' },
      {
        type: 'saveFailed',
        error: 'That tool prefix is taken.',
      }
    );
    expect(state).toMatchObject({ busy: false, error: 'That tool prefix is taken.' });
    expect(draftOf(state).name).toBe('Keeper Docs');
  });

  it('a save closes the form', () => {
    expect(
      fold({ type: 'addPressed' }, named, { type: 'saveStarted' }, { type: 'saved' })
    ).toMatchObject({
      draft: null,
      busy: false,
    });
  });
});

describe('the MCP server form: when Save is on', () => {
  it('is off until the server has a name and an address, and while a save is out', () => {
    expect(canSave(fold({ type: 'addPressed' }))).toBe(false);
    expect(canSave(fold({ type: 'addPressed' }, typed({ name: 'Keeper Docs' })))).toBe(false);
    expect(canSave(fold({ type: 'addPressed' }, named))).toBe(true);
    expect(canSave(fold({ type: 'addPressed' }, named, { type: 'saveStarted' }))).toBe(false);
  });

  it('an organization token has to be typed where none is stored', () => {
    const org = typed({ authMode: 'org', orgAuthKind: 'bearer' });
    expect(canSave(fold({ type: 'addPressed' }, named, org))).toBe(false);
    expect(canSave(fold({ type: 'addPressed' }, named, org, typed({ orgSecret: 'tok_1' })))).toBe(
      true
    );
  });

  it('an API key needs the header it goes in', () => {
    const key = typed({ authMode: 'org', orgAuthKind: 'header', orgSecret: 'key_1' });
    expect(canSave(fold({ type: 'addPressed' }, named, key))).toBe(false);
    expect(
      canSave(fold({ type: 'addPressed' }, named, key, typed({ orgAuthHeader: 'X-API-Key' })))
    ).toBe(true);
  });

  it('a stored token stays without being typed again, but a token is not an API key', () => {
    const stored = row({ authMode: 'org', orgAuthKind: 'bearer', hasOrgCredential: true });
    expect(canSave(fold({ type: 'editPressed', server: stored }))).toBe(true);
    const switched = fold(
      { type: 'editPressed', server: stored },
      typed({ orgAuthKind: 'header', orgAuthHeader: 'X-API-Key' })
    );
    expect(canSave(switched)).toBe(false);
  });

  it('client credentials need the client ID and its secret, typed or already stored', () => {
    const client = typed({ authMode: 'org', orgAuthKind: 'client' });
    expect(canSave(fold({ type: 'addPressed' }, named, client))).toBe(false);
    expect(
      canSave(fold({ type: 'addPressed' }, named, client, typed({ clientId: 'renkei' })))
    ).toBe(false);
    expect(
      canSave(
        fold(
          { type: 'addPressed' },
          named,
          client,
          typed({ clientId: 'renkei', clientSecret: 's' })
        )
      )
    ).toBe(true);
    const stored = row({
      authMode: 'org',
      orgAuthKind: 'client',
      clientId: 'renkei',
      hasClientSecret: true,
    });
    expect(canSave(fold({ type: 'editPressed', server: stored }))).toBe(true);
    expect(
      canSave(fold({ type: 'editPressed', server: stored }, typed({ clearClientSecret: true })))
    ).toBe(false);
  });

  it('client credentials send the client ID and secret, and no typed token', () => {
    const state = fold(
      { type: 'addPressed' },
      named,
      typed({
        authMode: 'org',
        orgAuthKind: 'client',
        clientId: 'renkei',
        clientSecret: 's3cret',
        orgSecret: 'typed before switching',
      })
    );
    const body = saveRequest(draftOf(state)).body;
    expect(body).toMatchObject({
      orgAuthKind: 'client',
      clientId: 'renkei',
      clientSecret: 's3cret',
    });
    expect(body).not.toHaveProperty('orgSecret');
  });

  it('an organization sign-in asks nothing of the form: it is done from the saved row', () => {
    const state = fold(
      { type: 'addPressed' },
      named,
      typed({ authMode: 'org', orgAuthKind: 'oauth' })
    );
    expect(canSave(state)).toBe(true);
  });

  it('a picture over 256 KB is refused before it is sent', () => {
    const state = fold({ type: 'addPressed' }, named, {
      type: 'iconPicked',
      name: 'logo.png',
      size: MAX_ICON_BYTES + 1,
    });
    expect(iconProblem(draftOf(state))).toBe('The picture is too large: 256 KB at most.');
    expect(canSave(state)).toBe(false);
    const unpicked = reducer(state, { type: 'iconUnpicked' });
    expect(canSave(unpicked)).toBe(true);
  });
});

describe('the MCP server form: what Save sends', () => {
  it('a new server is posted with its tool prefix', () => {
    const request = saveRequest(
      draftOf(fold({ type: 'addPressed' }, named, typed({ slug: 'keeper' })))
    );
    expect(request).toMatchObject({ url: '/api/admin/mcp-servers', method: 'POST' });
    expect(request.body).toMatchObject({ name: 'Keeper Docs', slug: 'keeper', authMode: 'oauth' });
    expect(request.body).not.toHaveProperty('orgAuthKind');
  });

  it('an edit is patched to the server, and never sends the prefix', () => {
    const request = saveRequest(draftOf(fold({ type: 'editPressed', server: row() })));
    expect(request).toMatchObject({ url: '/api/admin/mcp-servers/srv-1', method: 'PATCH' });
    expect(request.body).not.toHaveProperty('slug');
  });

  it('an API key goes with its header; a token goes alone', () => {
    const key = saveRequest(
      draftOf(
        fold(
          { type: 'addPressed' },
          named,
          typed({
            authMode: 'org',
            orgAuthKind: 'header',
            orgAuthHeader: 'X-API-Key',
            orgSecret: ' key_1 ',
          })
        )
      )
    );
    expect(key.body).toMatchObject({
      authMode: 'org',
      orgAuthKind: 'header',
      orgAuthHeader: 'X-API-Key',
      orgSecret: 'key_1',
    });
    const token = saveRequest(
      draftOf(
        fold(
          { type: 'addPressed' },
          named,
          typed({
            authMode: 'org',
            orgAuthKind: 'bearer',
            orgAuthHeader: 'left over',
            orgSecret: 'tok_1',
          })
        )
      )
    );
    expect(token.body).not.toHaveProperty('orgAuthHeader');
  });

  it('sends no secret when none was typed, and none for a sign-in', () => {
    const stored = row({ authMode: 'org', orgAuthKind: 'bearer', hasOrgCredential: true });
    expect(
      saveRequest(draftOf(fold({ type: 'editPressed', server: stored }))).body
    ).not.toHaveProperty('orgSecret');
    const signIn = fold(
      { type: 'editPressed', server: stored },
      typed({ orgAuthKind: 'oauth', orgSecret: 'typed before switching' })
    );
    expect(saveRequest(draftOf(signIn)).body).not.toHaveProperty('orgSecret');
  });

  it('says to remove the stored credential only when asked', () => {
    const stored = row({ authMode: 'org', orgAuthKind: 'bearer', hasOrgCredential: true });
    const state = fold(
      { type: 'editPressed', server: stored },
      typed({ clearOrgCredential: true })
    );
    expect(saveRequest(draftOf(state)).body).toMatchObject({ clearOrgCredential: true });
    expect(canSave(state)).toBe(true);
  });

  it('carries the picture’s address, empty for none', () => {
    const state = fold(
      { type: 'addPressed' },
      named,
      typed({ iconUrl: 'https://example.test/logo.svg' })
    );
    expect(saveRequest(draftOf(state)).body).toMatchObject({
      iconUrl: 'https://example.test/logo.svg',
    });
  });
});

describe('the MCP server form: the uploaded picture', () => {
  it('a picked file goes up after the save', () => {
    const state = fold({ type: 'addPressed' }, named, {
      type: 'iconPicked',
      name: 'logo.png',
      size: 900,
    });
    expect(iconStep(draftOf(state))).toBe('upload');
  });

  it('picking a file takes back "remove the uploaded picture": the new one replaces it', () => {
    const state = fold(
      { type: 'editPressed', server: row({ hasIcon: true }) },
      typed({ removeIcon: true }),
      { type: 'iconPicked', name: 'logo.png', size: 900 }
    );
    expect(draftOf(state).removeIcon).toBe(false);
    expect(iconStep(draftOf(state))).toBe('upload');
  });

  it('removing is a step only where there is a picture to remove', () => {
    const withIcon = fold(
      { type: 'editPressed', server: row({ hasIcon: true }) },
      typed({ removeIcon: true })
    );
    expect(iconStep(draftOf(withIcon))).toBe('remove');
    expect(iconStep(draftOf(fold({ type: 'editPressed', server: row() })))).toBeNull();
  });
});

describe('the MCP server form: what it shows', () => {
  it('tucks the OAuth client fields away where somebody signs in, and sets them out where they are the credential', () => {
    const draft = (patch: Partial<Draft>) => draftOf(fold({ type: 'addPressed' }, typed(patch)));
    expect(clientSettings(draft({ authMode: 'oauth' }))).toBe('advanced');
    expect(clientSettings(draft({ authMode: 'org', orgAuthKind: 'oauth' }))).toBe('advanced');
    expect(clientSettings(draft({ authMode: 'org', orgAuthKind: 'client' }))).toBe('required');
    expect(clientSettings(draft({ authMode: 'org', orgAuthKind: 'bearer' }))).toBe('hidden');
    expect(clientSettings(draft({ authMode: 'none' }))).toBe('hidden');
  });

  it('says a stored token or key is replaced by typing', () => {
    const stored = row({ authMode: 'org', orgAuthKind: 'header', hasOrgCredential: true });
    expect(orgSecretLabel(draftOf(fold({ type: 'editPressed', server: stored })))).toBe(
      'API key (stored — type to replace)'
    );
    expect(
      orgSecretLabel(
        draftOf(fold({ type: 'addPressed' }, typed({ authMode: 'org', orgAuthKind: 'bearer' })))
      )
    ).toBe('Token');
  });
});

describe('an MCP server’s row', () => {
  const texts = (server: ServerRow) => rowBadges(server).map((badge) => badge.text);

  it('says how the server is reached and whether it is offered', () => {
    expect(texts(row())).toEqual(['Streamable HTTP']);
    expect(texts(row({ transport: 'sse', authMode: 'none', enabled: false }))).toEqual([
      'SSE',
      'no sign-in',
      'off',
    ]);
  });

  it('says whether the organization’s credential is there yet', () => {
    const shared = row({ authMode: 'org', orgAuthKind: 'bearer' });
    expect(texts(shared)).toContain('not ready yet');
    expect(
      texts(row({ authMode: 'org', orgAuthKind: 'bearer', hasOrgCredential: true }))
    ).toContain('organization account');
  });

  it('offers the organization’s sign-in only on a server that uses one', () => {
    expect(orgSignIn(row())).toBeNull();
    expect(orgSignIn(row({ authMode: 'org', orgAuthKind: 'bearer' }))).toBeNull();
    const signIn = row({ authMode: 'org', orgAuthKind: 'oauth' });
    expect(orgSignIn(signIn)).toEqual({
      href: '/api/admin/mcp-servers/srv-1/authorize',
      label: 'Sign in for the organization',
    });
    expect(orgSignIn({ ...signIn, hasOrgCredential: true })?.label).toBe('Sign in again');
  });
});

describe('checking an MCP server', () => {
  const two = { count: 2, names: ['lookup_policy', 'file_claim'] };

  it('a saved server is checked at once, unless it is switched off', () => {
    expect(checkAfterSave(row())).toBe('srv-1');
    expect(checkAfterSave(row({ enabled: false }))).toBeNull();
  });

  it('remembers what each server’s last check said', () => {
    const state = fold({ type: 'checkStarted', id: 'srv-1' });
    expect(state.notes).toEqual({ 'srv-1': 'Checking…' });
    expect(isChecking(state, 'srv-1')).toBe(true);
    expect(isChecking(state, 'srv-2')).toBe(false);
    expect(
      isChecking(
        reducer(state, { type: 'checkAnswered', id: 'srv-1', text: 'Reachable.' }),
        'srv-1'
      )
    ).toBe(false);
    expect(
      reducer(state, { type: 'checkAnswered', id: 'srv-1', text: 'Reachable.' }).notes
    ).toEqual({ 'srv-1': 'Reachable.' });
  });

  it('says why a server could not be checked', () => {
    expect(checkText({ ok: false, message: 'No such host.', server: row() })).toBe('No such host.');
    expect(checkText({ ok: false, server: row() })).toBe('The server could not be checked.');
  });

  it('says where a server signs people in and how Renkei is registered there', () => {
    expect(checkText({ ok: true, server: row() })).toContain(
      'Reachable — signs in at https://login.example.test. Renkei will register itself on first connect.'
    );
    expect(checkText({ ok: true, server: row({ clientId: 'abc' }) })).toContain(
      'Renkei has a client registered there.'
    );
    expect(checkText({ ok: true, server: row({ supportsRegistration: false }) })).toContain(
      'enter the client ID it issued for Renkei'
    );
  });

  it('a server each person signs in to shows its tools only to an admin who is connected', () => {
    expect(checkText({ ok: true, server: row(), tools: null })).toContain(
      'Connect it yourself on the Connectors page to see the tools it lists.'
    );
    expect(checkText({ ok: true, server: row(), tools: two })).toContain(
      'It lists 2 tools: lookup_policy, file_claim.'
    );
  });

  it('says an open server is open, and what it lists', () => {
    expect(checkText({ ok: true, open: true, server: row(), tools: two })).toBe(
      'Reachable — this server asked for no sign-in, so anyone can use it. It lists 2 tools: lookup_policy, file_claim.'
    );
    expect(checkText({ ok: true, server: row({ authMode: 'none' }), tools: two })).toContain(
      'Reachable — no sign-in is used for this server.'
    );
  });

  it('names the first tools and counts the rest', () => {
    const many = { count: 11, names: ['a', 'b', 'c'] };
    expect(checkText({ ok: true, server: row({ authMode: 'none' }), tools: many })).toContain(
      'It lists 11 tools: a, b, c and 8 more.'
    );
    const one = { count: 1, names: ['only'] };
    expect(checkText({ ok: true, server: row({ authMode: 'none' }), tools: one })).toContain(
      'It lists 1 tool: only.'
    );
  });

  it('says a server that lists no tools gives a chat nothing to find', () => {
    const none = { count: 0, names: [] };
    expect(checkText({ ok: true, server: row({ authMode: 'none' }), tools: none })).toContain(
      'It lists no tools, so there is nothing for a chat to find or call'
    );
  });

  it('says the credential did not work when the server refused it', () => {
    const key = row({ authMode: 'org', orgAuthKind: 'header', hasOrgCredential: true });
    expect(
      checkText({
        ok: true,
        server: key,
        tools: null,
        toolsProblem: 'The server refused the organization’s credential.',
      })
    ).toBe(
      'Reachable — everyone uses the credential the organization holds. Its tools could not be listed: The server refused the organization’s credential.'
    );
  });

  it('does not ask for tools where the organization’s credential is not there yet', () => {
    const key = row({ authMode: 'org', orgAuthKind: 'header' });
    expect(checkText({ ok: true, server: key, tools: null })).toBe(
      'Reachable — but no token or key is stored yet, so nobody is offered this server.'
    );
    const signIn = row({ authMode: 'org', orgAuthKind: 'oauth' });
    expect(checkText({ ok: true, server: signIn, tools: null })).toContain(
      'until an admin signs in for the organization'
    );
    expect(checkText({ ok: true, server: signIn, tools: null })).not.toContain(
      'Connect it yourself'
    );
  });

  it('says an admin has signed in for the organization, and what that sign-in lists', () => {
    const signedIn = row({ authMode: 'org', orgAuthKind: 'oauth', hasOrgCredential: true });
    const text = checkText({ ok: true, server: signedIn, tools: two });
    expect(text).toContain('An admin has signed in for the organization.');
    expect(text).toContain('It lists 2 tools');
  });

  it('says client credentials get Renkei its own token, and what that token lists', () => {
    const client = row({
      authMode: 'org',
      orgAuthKind: 'client',
      clientId: 'renkei',
      hasClientSecret: true,
    });
    expect(checkText({ ok: true, server: client, tools: two })).toBe(
      'Reachable — Renkei gets its own token at https://login.example.test with the client ID and secret. It lists 2 tools: lookup_policy, file_claim.'
    );
    expect(
      checkText({
        ok: true,
        server: client,
        tools: null,
        toolsProblem:
          'No token could be obtained with the client ID and secret; check them and the scopes.',
      })
    ).toContain('Its tools could not be listed: No token could be obtained');
  });
});
