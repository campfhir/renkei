import { indexableSources } from './sources.model';

const titles = (connections: Parameters<typeof indexableSources>[0]) =>
  indexableSources(connections).map((source) => source.title);

describe('the sources a person can add to knowledge', () => {
  it('offers nothing to someone with no connection', () => {
    expect(titles({ jira: false, confluence: false })).toEqual([]);
  });

  it('offers each connected source, Jira first', () => {
    expect(
      titles({ jira: true, confluence: true, microsoft: { scopes: ['Sites.Read.All'] } })
    ).toEqual(['Jira', 'Confluence', 'SharePoint']);
    expect(titles({ jira: false, confluence: true })).toEqual(['Confluence']);
  });

  it('offers SharePoint only with Sites.Read.All granted, or on an old grant', () => {
    expect(
      titles({ jira: false, confluence: false, microsoft: { scopes: ['Chat.Read'] } })
    ).toEqual([]);
    expect(titles({ jira: false, confluence: false, microsoft: { scopes: null } })).toEqual([
      'SharePoint',
    ]);
  });
});
