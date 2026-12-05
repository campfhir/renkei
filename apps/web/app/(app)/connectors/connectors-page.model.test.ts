/**
 * The person's Connectors page: which cards it draws and in what order,
 * which of them sits under "Needs setup", what each card hosts, and the
 * ceilings, remove links and catalog it is handed. Moved from
 * e2e/connectors.spec.ts, which added Zoom and WebEx, watched both sit under
 * "Needs setup", connected Zoom and watched it move under "Connected", then
 * disconnected it and watched it move back.
 */

import {
  anyConnectorCard,
  atlassianProducts,
  suiteOf,
  catalogItems,
  ceilingFrom,
  connectorCards,
  microsoftShownKeys,
  pageSections,
  removableProducts,
  storedScopes,
  webexAllSpaces,
  zoomMissingScopes,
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

  it('with nothing to set up the connected cards carry no heading', () => {
    expect(
      sections({ shown: new Set(['zoom', 'webex']), grants: new Set(['zoom', 'webex']) })
    ).toEqual({ needsSetup: [], settled: ['webex', 'zoom'], settledHeading: null });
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

  it('the browser secrets card is never something to set up', () => {
    expect(sections({ browserSecrets: true })).toEqual({
      needsSetup: [],
      settled: ['browser-secrets'],
      settledHeading: null,
    });
  });
});

describe('the Atlassian rows', () => {
  it('hosts Jira and JSM only where the org registered each app', () => {
    expect(atlassianProducts(new Set(['jira']), new Set(['atlassian']))).toEqual({
      jira: true,
      jsm: false,
      jiraAdmin: false,
      confluence: false,
      bitbucket: false,
    });
    expect(atlassianProducts(new Set(['jira']), new Set(['atlassian', 'atlassian-jsm'])).jsm).toBe(
      true
    );
  });

  it('is a row per product, each needing setup on its own grant', () => {
    const shown = new Set(['jira', 'jira-admin', 'atlassian-confluence', 'atlassian-bitbucket']);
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

describe('whether the page has any connector card', () => {
  it('is false with nothing added, so the page offers "Nothing added yet"', () => {
    expect(anyConnectorCard(new Set(), 0)).toBe(false);
  });

  it('counts one Salesforce org or one server', () => {
    expect(anyConnectorCard(new Set(['salesforce-admin:prod']), 0)).toBe(true);
    expect(anyConnectorCard(new Set(['mirth:abc']), 0)).toBe(true);
  });

  it('counts an offered MCP server, and any single product', () => {
    expect(anyConnectorCard(new Set(), 1)).toBe(true);
    expect(anyConnectorCard(new Set(['zoom']), 0)).toBe(true);
    expect(anyConnectorCard(new Set(['sharepoint']), 0)).toBe(true);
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

  it('the Add connector catalog marks each offered entry added and connected', () => {
    expect(
      catalogItems({
        available: [{ capabilityKey: 'zoom' }, { capabilityKey: 'webex' }],
        shown: new Set(['zoom']),
        connected: new Set(['webex']),
        added: ['zoom'],
      })
    ).toEqual([
      { entry: { capabilityKey: 'zoom' }, added: true, connected: false },
      { entry: { capabilityKey: 'webex' }, added: false, connected: true },
    ]);
  });

  it("Zoom's warning lists the scopes asked for that the token does not carry", () => {
    expect(
      zoomMissingScopes({
        requestedScopes: ['meeting:read', 'recording:read'],
        grantedScopes: ['meeting:read'],
      })
    ).toEqual(['recording:read']);
  });

  it('Zoom claims no drift without a grant or without recorded granted scopes', () => {
    expect(zoomMissingScopes(undefined)).toEqual([]);
    expect(zoomMissingScopes({ requestedScopes: ['a'], grantedScopes: null })).toEqual([]);
    expect(zoomMissingScopes({ requestedScopes: null, grantedScopes: ['a'] })).toEqual([]);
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
    expect(anyConnectorCard(new Set(['mirth:test']), 0)).toBe(true);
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
