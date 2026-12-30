/**
 * `sources` maps caller-facing names onto provider+kind filters that are
 * ANDed together in SQL. The trap this guards: some sources pin a
 * `metadata.kind` and others don't, so naively unioning kinds would AND a
 * kind filter against providers whose chunks carry no kind at all and
 * silently return nothing for them.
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
jest.mock('@renkei/crypto', () => ({ parseEncryptionKey: () => ({ ok: false }) }));
jest.mock('@renkei/connector-config', () => ({
  readConnectorConfigCached: async () => ({ ok: false }),
}));
jest.mock('@renkei/connector-webex', () => ({
  WEBEX_CONNECTOR: 'webex',
  WebexClient: class {},
  createWebexAccessVerifier: () => ({ provider: 'webex' }),
}));
jest.mock('@renkei/connector-microsoft', () => ({
  MICROSOFT_CONNECTOR: 'microsoft',
  createMicrosoftAccessVerifier: () => ({ provider: 'microsoft' }),
}));
jest.mock('@renkei/connector-zoom', () => ({
  ZOOM_CONNECTOR: 'zoom',
  createZoomAccessVerifier: () => ({ provider: 'zoom' }),
}));
jest.mock('@renkei/knowledge', () => ({
  resolveEmbeddingProvider: async () => null,
  searchKnowledge: async () => ({ ok: true, val: { hits: [], elided: 0 } }),
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    info: () => undefined,
    debug: () => undefined,
    verbose: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  },
}));

import { sourceFiltersFor, KNOWLEDGE_SOURCE_NAMES } from './index';

describe('sourceFiltersFor', () => {
  it('returns no filters when nothing is selected', () => {
    expect(sourceFiltersFor([])).toEqual([]);
  });

  it('maps a product name onto the stored provider, not the product name', () => {
    // The column says 'microsoft'; nobody calling this tool would guess that.
    expect(sourceFiltersFor(['sharepoint'])).toEqual([{ provider: 'sharepoint', kind: 'doc' }]);
    // A person's own drive is read by the same watch and is a source of its own.
    expect(sourceFiltersFor(['onedrive'])).toEqual([{ provider: 'sharepoint', kind: 'onedrive' }]);
  });

  it('offers no mail or calendar source — neither is indexed', () => {
    // Personal content: it never reaches the index, so a name for it would
    // only ever filter to nothing. Unknown here, same as any other typo.
    expect(sourceFiltersFor(['outlook_mail', 'outlook_calendar'])).toEqual([]);
    expect(KNOWLEDGE_SOURCE_NAMES).not.toContain('outlook_mail');
    expect(KNOWLEDGE_SOURCE_NAMES).not.toContain('outlook_calendar');
  });

  it('keeps a kinded source kinded when paired with an unkinded one', () => {
    // The bug this replaced: to keep Zoom (which pins no kind), the kind
    // filter was dropped wholesale, so a kinded selection also returned
    // every other kind its provider stored. Each source now carries its own
    // kind and the pairs are OR-ed.
    expect(sourceFiltersFor(['sharepoint', 'zoom'])).toEqual([
      { provider: 'sharepoint', kind: 'doc' },
      { provider: 'zoom' },
    ]);
  });

  it('ignores unknown source names rather than filtering to nothing', () => {
    expect(sourceFiltersFor(['not_a_source'])).toEqual([]);
    expect(sourceFiltersFor(['not_a_source', 'jira'])).toEqual([{ provider: 'jira' }]);
  });

  it('exposes every source name the tool schema offers', () => {
    expect(KNOWLEDGE_SOURCE_NAMES).toEqual(
      expect.arrayContaining(['sharepoint', 'zoom', 'webex', 'confluence', 'jira'])
    );
  });
});
