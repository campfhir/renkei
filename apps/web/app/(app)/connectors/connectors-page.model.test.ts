/**
 * The person's Connectors page: which cards it draws and in what order,
 * which of them sits under "Needs setup", what each card hosts, and the
 * ceilings, remove links and catalog it is handed. Moved from
 * e2e/connectors.spec.ts, which added Zoom and WebEx, watched both sit under
 * "Needs setup", connected Zoom and watched it move under "Connected", then
 * disconnected it and watched it move back.
 */

import {
  atlassianProducts,
  suiteOf,
  catalogItems,
  ceilingFrom,
  connectorCards,
  microsoftShownKeys,
  pageSections,
  rowOf,
  signInOf,
  splitDeveloperCards,
  removableProducts,
  storedScopes,
  webexAllSpaces,
  type CardsInput,
} from './connectors-page.model';

function input(overrides: Partial<CardsInput> = {}): CardsInput {
  return {
    shown: new Set(),
    grants: new Set(),
    enabledConfigs: new Set(),
    salesforce: [],
    fileshares: [],
    mirth: [],
    admanager: [],
    mcpServers: [],
    browserSecrets: false,
    ...overrides,
  };
}

const keys = (cards: { key: string }[]) => cards.map((card) => card.key);

function sections(overrides: Partial<CardsInput>) {
  const { needsSetup, settled, settledHeading } = pageSections(connectorCards(input(overrides)));
  return { needsSetup: keys(needsSetup), settled: keys(settled), settledHeading };
}

describe('the connectors page sections', () => {
  it('Zoom and WebEx added but not connected both sit under "Needs setup"', () => {
    expect(sections({ shown: new Set(['zoom', 'webex']) })).toEqual({
      needsSetup: ['webex', 'zoom'],
      settled: [],
      settledHeading: null,
    });
  });

  it('connecting Zoom moves it under "Connected" while WebEx stays in "Needs setup"', () => {
    expect(sections({ shown: new Set(['zoom', 'webex']), grants: new Set(['zoom']) })).toEqual({
      needsSetup: ['webex'],
      settled: ['zoom'],
      settledHeading: 'Connected',
    });
  });

  it('what is connected is headed "Connected", with or without something to set up above it', () => {
    expect(
      sections({ shown: new Set(['zoom', 'webex']), grants: new Set(['zoom', 'webex']) })
    ).toEqual({ needsSetup: [], settled: ['webex', 'zoom'], settledHeading: 'Connected' });
  });

  it('draws nothing when nothing is added or connected', () => {
    expect(connectorCards(input())).toEqual([]);
  });

  it('keeps every card in the page order inside each section', () => {
    const shown = new Set([
      'github',
      'zoom',
      'entra-developer',
      'fabric',
      'powerbi',
      'teams',
      'webex',
      'confluence',
      'atlassian-confluence',
      'onbase',
      'fileshares',
    ]);
    const all = connectorCards(
      input({
        shown,
        mcpServers: [{ slug: 'keeper', authMode: 'none', connected: false }],
        browserSecrets: true,
      })
    );
    expect(keys(all)).toEqual([
      'atlassian-confluence',
      'webex',
      'microsoft',
      'entra-developer',
      'fabric',
      'powerbi',
      'zoom',
      'github',
      'onbase',
      'fileshares',
      'mcp-keeper',
      'browser-secrets',
    ]);
  });

  it('Microsoft is one consent: any panel shown and no grant needs setup, the grant settles it', () => {
    expect(sections({ shown: new Set(['onedrive']) }).needsSetup).toEqual(['microsoft']);
    expect(
      sections({ shown: new Set(['onedrive', 'teams']), grants: new Set(['microsoft']) }).settled
    ).toEqual(['microsoft']);
  });

  it('Fabric is its own consent: connecting Microsoft 365 does not settle it', () => {
    expect(
      sections({ shown: new Set(['onedrive', 'fabric']), grants: new Set(['microsoft']) })
    ).toMatchObject({ needsSetup: ['fabric'], settled: ['microsoft'] });
    expect(sections({ shown: new Set(['fabric']), grants: new Set(['fabric']) }).settled).toEqual([
      'fabric',
    ]);
  });

  it('Power BI is its own consent too: neither Microsoft 365 nor Fabric settles it', () => {
    expect(
      sections({ shown: new Set(['fabric', 'powerbi']), grants: new Set(['microsoft', 'fabric']) })
    ).toMatchObject({ needsSetup: ['powerbi'], settled: ['fabric'] });
    expect(sections({ shown: new Set(['powerbi']), grants: new Set(['powerbi']) }).settled).toEqual(
      ['powerbi']
    );
  });

  it('the browser secrets card is never something to set up, and sits with the developer tools', () => {
    const cards = connectorCards(input({ shown: new Set(['zoom']), browserSecrets: true }));
    expect(cards.every((card) => card.key === 'zoom' || !card.needsAttention)).toBe(true);
    const { connections, developer } = splitDeveloperCards(cards);
    expect(keys(connections)).toEqual(['zoom']);
    expect(keys(developer)).toEqual(['browser-secrets']);
  });
});

describe('the Atlassian rows', () => {
  it('shows Jira and Jira Service Management each on its own key', () => {
    expect(atlassianProducts(new Set(['jira']), new Set(['atlassian', 'atlassian-jsm']))).toEqual({
      jira: true,
      jsm: false,
      jiraAdmin: false,
      confluence: false,
      bitbucket: false,
    });
    expect(
      atlassianProducts(new Set(['jsm']), new Set(['atlassian', 'atlassian-jsm']))
    ).toMatchObject({ jira: false, jsm: true });
  });

  it('Service Management alone is a row of its own, with no Jira row beside it', () => {
    expect(
      sections({ shown: new Set(['jsm']), enabledConfigs: new Set(['atlassian-jsm']) }).needsSetup
    ).toEqual(['jsm']);
  });

  it('is a row per product, each needing setup on its own grant', () => {
    const shown = new Set([
      'jira',
      'jsm',
      'jira-admin',
      'atlassian-confluence',
      'atlassian-bitbucket',
    ]);
    const enabledConfigs = new Set(['atlassian', 'atlassian-jsm']);
    expect(
      sections({ shown, enabledConfigs, grants: new Set(['atlassian', 'atlassian-confluence']) })
    ).toEqual({
      needsSetup: ['jsm', 'jira-admin', 'atlassian-bitbucket'],
      settled: ['jira', 'atlassian-confluence'],
      settledHeading: 'Connected',
    });
  });

  it('a Jira the org has not registered keeps its row, with nothing to set up', () => {
    expect(sections({ shown: new Set(['jira']) }).settled).toEqual(['jira']);
  });

  it('a link to the suite lands on its first row', () => {
    expect(suiteOf('jsm')).toBe('atlassian');
    expect(suiteOf('onbase-admin')).toBe('hyland');
    expect(suiteOf('github')).toBeNull();
  });
});

describe('the Hyland rows', () => {
  it('OnBase and OnBase admin are each a row, set up on its own', () => {
    expect(sections({ shown: new Set(['onbase-admin']) }).needsSetup).toEqual(['onbase-admin']);
    expect(
      sections({ shown: new Set(['onbase', 'onbase-admin']), grants: new Set(['onbase']) })
    ).toEqual({
      needsSetup: ['onbase-admin'],
      settled: ['onbase'],
      settledHeading: 'Connected',
    });
  });
});

describe('file shares, one card for every share', () => {
  it('needs setup while any registered share is unconnected', () => {
    expect(
      sections({
        shown: new Set(['fileshares']),
        fileshares: [{ connected: true }, { connected: false }],
      }).needsSetup
    ).toEqual(['fileshares']);
    expect(
      sections({ shown: new Set(['fileshares']), fileshares: [{ connected: true }] }).settled
    ).toEqual(['fileshares']);
  });

  it('with nothing registered there is nothing to set up', () => {
    expect(sections({ shown: new Set(['fileshares']) }).settled).toEqual(['fileshares']);
  });
});

describe('the remote MCP servers', () => {
  const keeper = { slug: 'keeper', authMode: 'oauth', connected: false };
  const wiki = { slug: 'wiki', authMode: 'none', connected: false };

  it('draws nothing when the person added none', () => {
    expect(connectorCards(input({ mcpServers: [] }))).toEqual([]);
  });

  it('draws a card per server, each under its own key', () => {
    expect(connectorCards(input({ mcpServers: [keeper, wiki] }))).toEqual([
      { kind: 'mcp-server', key: 'mcp-keeper', slug: 'keeper', needsAttention: true },
      { kind: 'mcp-server', key: 'mcp-wiki', slug: 'wiki', needsAttention: false },
    ]);
  });

  it('a server needs setup only while it signs the person in and they have not', () => {
    expect(sections({ mcpServers: [keeper, wiki] })).toMatchObject({
      needsSetup: ['mcp-keeper'],
      settled: ['mcp-wiki'],
    });
    expect(sections({ mcpServers: [{ ...keeper, connected: true }] }).settled).toEqual([
      'mcp-keeper',
    ]);
    expect(
      sections({ mcpServers: [{ slug: 'shared', authMode: 'org', connected: false }] }).settled
    ).toEqual(['mcp-shared']);
  });
});

describe('the Salesforce cards', () => {
  it('draws a card per org the person added, each set up and removed on its own', () => {
    const cards = connectorCards(
      input({
        shown: new Set(['salesforce:prod', 'salesforce:sandbox']),
        salesforce: [
          { kindKey: 'salesforce', orgKeys: ['prod', 'sandbox'], connectedOrgs: ['sandbox'] },
        ],
      })
    );
    expect(cards).toEqual([
      {
        kind: 'salesforce',
        key: 'salesforce:prod',
        kindKey: 'salesforce',
        orgKey: 'prod',
        needsAttention: true,
      },
      {
        kind: 'salesforce',
        key: 'salesforce:sandbox',
        kindKey: 'salesforce',
        orgKey: 'sandbox',
        needsAttention: false,
      },
    ]);
  });

  it('an org the person removed, or never added, has no card', () => {
    expect(
      keys(
        connectorCards(
          input({
            shown: new Set(['salesforce:sandbox']),
            salesforce: [
              { kindKey: 'salesforce', orgKeys: ['prod', 'sandbox'], connectedOrgs: [] },
            ],
          })
        )
      )
    ).toEqual(['salesforce:sandbox']);
  });

  it('a connection to an org since removed gets its own card, always under "Needs setup"', () => {
    expect(
      sections({
        shown: new Set(['salesforce:prod']),
        salesforce: [
          { kindKey: 'salesforce', orgKeys: ['prod'], connectedOrgs: ['prod', null] },
          { kindKey: 'salesforce-admin', orgKeys: [], connectedOrgs: [null, null] },
        ],
      })
    ).toEqual({
      needsSetup: ['salesforce:removed', 'salesforce-admin:removed'],
      settled: ['salesforce:prod'],
      settledHeading: 'Connected',
    });
  });

  it('come after GitHub and before Hyland', () => {
    expect(
      keys(
        connectorCards(
          input({
            shown: new Set(['github', 'onbase', 'salesforce:prod']),
            salesforce: [{ kindKey: 'salesforce', orgKeys: ['prod'], connectedOrgs: [] }],
          })
        )
      )
    ).toEqual(['github', 'salesforce:prod', 'onbase']);
  });
});

describe('what the cards are handed', () => {
  it('the ceiling is the org saved scopes, or the catalog defaults', () => {
    expect(ceilingFrom({ scopes: 'a b  c' }, 'x y')).toEqual(['a', 'b', 'c']);
    expect(ceilingFrom({ scopes: '' }, 'x y')).toEqual(['x', 'y']);
    expect(ceilingFrom(null, 'x y')).toEqual(['x', 'y']);
    expect(ceilingFrom({ scopes: ['a'] }, 'x')).toEqual(['x']);
    expect(storedScopes(undefined)).toBeNull();
    expect(storedScopes({ scopes: 'a' })).toBe('a');
  });

  it('the Microsoft panels on the page, in the card order', () => {
    expect(microsoftShownKeys(new Set(['teams', 'microsoft', 'zoom']))).toEqual([
      'microsoft',
      'teams',
    ]);
  });

  it('offers to take back off only products on the page with nothing connected', () => {
    const catalog = { shown: new Set(['jira', 'jira-admin']), connected: new Set(['jira-admin']) };
    expect(
      removableProducts(catalog, ['jira', 'jira-admin', 'atlassian-confluence'], (key) =>
        key.toUpperCase()
      )
    ).toEqual([{ capabilityKey: 'jira', label: 'JIRA' }]);
  });

  const CONSENT = { jiraEnabled: true, jiraCeiling: ['read:jira-work', 'write:jira-work'] };

  it('what the page offers marks each entry added and connected, and names its row and sign-in', () => {
    expect(
      catalogItems(
        {
          available: [{ capabilityKey: 'zoom' }, { capabilityKey: 'mirth:east' }],
          shown: new Set(['zoom']),
          connected: new Set(['mirth:east']),
          added: ['zoom'],
        },
        CONSENT
      )
    ).toEqual([
      {
        entry: { capabilityKey: 'zoom' },
        added: true,
        connected: false,
        row: 'zoom',
        signIn: '/api/zoom/authorize',
      },
      {
        entry: { capabilityKey: 'mirth:east' },
        added: false,
        connected: true,
        row: 'mirth:east',
        signIn: null,
      },
    ]);
  });

  it('Connect goes to the consent of a product that has one, asking for everything allowed', () => {
    // No `scopes` on the address: the route asks for the organization's whole ceiling.
    expect(signInOf('microsoft', CONSENT)).toBe('/api/microsoft/authorize');
    expect(signInOf('sharepoint', CONSENT)).toBe('/api/microsoft/authorize');
    expect(signInOf('jira', CONSENT)).toBe('/api/mcp/authorize');
    expect(signInOf('jsm', CONSENT)).toBe('/api/atlassian-jsm/authorize');
  });

  it('a product for admins, or one that signs in with a token or a password, opens its row', () => {
    for (const key of ['jira-admin', 'onbase-admin', 'entra-developer', 'fileshares', 'mirth:east'])
      expect(signInOf(key, CONSENT)).toBeNull();
    expect(signInOf('salesforce:prod', CONSENT)).toBeNull();
    expect(signInOf('mcp-acme', CONSENT)).toBeNull();
  });

  it('Jira opens its row while its app is not registered, or when everything is too much to ask at once', () => {
    expect(signInOf('jira', { ...CONSENT, jiraEnabled: false })).toBeNull();
    const many = Array.from({ length: 200 }, (_, n) => `read:something-long-${n}:jira`);
    expect(signInOf('jira', { ...CONSENT, jiraCeiling: many })).toBeNull();
  });

  it('the Microsoft 365 products share one row; everything else has its own', () => {
    expect(rowOf('microsoft')).toBe('microsoft');
    expect(rowOf('sharepoint')).toBe('microsoft');
    expect(rowOf('onenote')).toBe('microsoft');
    expect(rowOf('jsm')).toBe('jsm');
    expect(rowOf('mirth:east')).toBe('mirth:east');
    expect(rowOf('mcp-acme')).toBe('mcp-acme');
  });

  it('WebEx reads every space only when the grant says so', () => {
    expect(webexAllSpaces({ metadata: { allSpaces: true } })).toBe(true);
    expect(webexAllSpaces({ metadata: { allSpaces: 'yes' } })).toBe(false);
    expect(webexAllSpaces({ metadata: [] })).toBe(false);
    expect(webexAllSpaces(undefined)).toBe(false);
  });
});

describe('Mirth and ADManager Plus, a connector for each server', () => {
  const servers = [
    { id: 'prod', connected: true },
    { id: 'test', connected: false },
  ];

  it.each(['mirth', 'admanager'] as const)(
    '%s: a connected server is settled while another still needs setup',
    (product) => {
      const shown = new Set([`${product}:prod`, `${product}:test`]);
      const { needsSetup, settled } = sections({ shown, [product]: servers });
      expect(needsSetup).toEqual([`${product}:test`]);
      expect(settled).toEqual([`${product}:prod`]);
    }
  );

  it('a server the person has not added has no row', () => {
    expect(keys(connectorCards(input({ shown: new Set(['mirth:test']), mirth: servers })))).toEqual(
      ['mirth:test']
    );
  });

  it('the first row of a product carries its tour', () => {
    const cards = connectorCards(
      input({ shown: new Set(['mirth:prod', 'mirth:test']), mirth: servers })
    );
    expect(cards).toMatchObject([
      { key: 'mirth:prod', first: true },
      { key: 'mirth:test', first: false },
    ]);
  });
});
