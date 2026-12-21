/**
 * What the Connectors page offers a person to connect: the three most
 * people start with, the rest under a search, and what Connect sends.
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import {
  addRequestOf,
  afterConnect,
  benefitOfItem,
  emptyNote,
  initOffers,
  listedOffers,
  moreOffers,
  offerFound,
  offersReducer,
  starterOffers,
  type CatalogItem,
  type OffersAction,
  type OffersState,
} from './connect-offers.model';

function entry(capabilityKey: string, label: string, keywords: string[] = []): ConnectorEntry {
  return {
    capabilityKey,
    configKey: capabilityKey,
    label,
    summary: `${label} things.`,
    toolPrefix: `${capabilityKey}_*`,
    category: 'communications',
    keywords,
    grantProviders: [capabilityKey],
    userConnectable: true,
    togglable: true,
  };
}

function item(
  capabilityKey: string,
  label: string,
  where: Partial<Pick<CatalogItem, 'added' | 'connected' | 'row' | 'signIn'>> & {
    keywords?: string[];
  } = {}
): CatalogItem {
  return {
    entry: entry(capabilityKey, label, where.keywords),
    added: where.added ?? false,
    connected: where.connected ?? false,
    row: where.row ?? capabilityKey,
    signIn: where.signIn ?? null,
  };
}

const OUTLOOK = item('microsoft', 'Outlook', {
  row: 'microsoft',
  signIn: '/api/microsoft/authorize',
  keywords: ['email'],
});
const SHAREPOINT = item('sharepoint', 'SharePoint', { row: 'microsoft' });
const JIRA = item('jira', 'Jira', { keywords: ['tickets'] });
const JSM = item('jsm', 'Jira Service Management', {
  signIn: '/api/atlassian-jsm/authorize',
  keywords: ['tickets'],
});
const ZOOM = item('zoom', 'Zoom', { keywords: ['meetings'] });
const GITHUB = item('github', 'GitHub');
const EVERYTHING = [JIRA, JSM, OUTLOOK, SHAREPOINT, ZOOM, GITHUB];

function fold(actions: OffersAction[], from: OffersState = initOffers(null)): OffersState {
  return actions.reduce(offersReducer, from);
}

describe('the three most people start with', () => {
  it('are Outlook, Jira with Jira Service Management, and SharePoint, in that order', () => {
    expect(starterOffers(EVERYTHING).map((offer) => [offer.title, offer.add, offer.row])).toEqual([
      ['Outlook', ['microsoft'], 'microsoft'],
      ['Jira and Jira Service Management', ['jira', 'jsm'], 'jira'],
      ['SharePoint', ['sharepoint'], 'microsoft'],
    ]);
  });

  it('one already on the page is not offered again', () => {
    const connected = [{ ...OUTLOOK, connected: true }, { ...SHAREPOINT, added: true }, JIRA, JSM];
    expect(starterOffers(connected).map((offer) => offer.id)).toEqual(['jira']);
  });

  it('Jira connected, Jira Service Management is still offered, for the half that is missing', () => {
    const [offer] = starterOffers([{ ...JIRA, connected: true }, JSM]);
    expect(offer).toMatchObject({ id: 'jira', add: ['jsm'], row: 'jsm' });
    // The card keeps the first product's icon.
    expect(offer.icon.capabilityKey).toBe('jira');
  });

  it('what the organization does not offer this person is not a starter', () => {
    expect(starterOffers([ZOOM, GITHUB])).toEqual([]);
    expect(starterOffers([JSM]).map((offer) => offer.add)).toEqual([['jsm']]);
  });
});

describe('a link to a connector not on the page', () => {
  const TEAMS = item('teams', 'Teams', { row: 'microsoft', keywords: ['chat'] });
  const all = [...EVERYTHING, TEAMS];

  it('leads to the starter that would connect it', () => {
    expect(offerFound(all, { find: 'outlook', row: 'microsoft' })).toEqual({
      kind: 'starter',
      id: 'outlook',
    });
  });

  it('SharePoint on the Microsoft 365 card is its own starter, not Outlook’s', () => {
    expect(offerFound(all, { find: 'sharepoint', row: 'microsoft' })).toEqual({
      kind: 'starter',
      id: 'sharepoint',
    });
  });

  it('a product on that card that is no starter is searched for in the list', () => {
    expect(offerFound(all, { find: 'teams', row: 'microsoft' })).toEqual({
      kind: 'list',
      query: 'teams',
    });
  });

  it('Jira under the suite’s name is the Jira starter, which the list leaves out', () => {
    const jira = { ...JIRA, entry: { ...JIRA.entry, suite: 'atlassian' as const } };
    expect(offerFound([jira, ZOOM], { find: 'jira', row: 'atlassian' })).toEqual({
      kind: 'starter',
      id: 'jira',
    });
  });

  it('words that name nothing on the card lead to its first offer', () => {
    expect(offerFound(all, { find: 'connect calendar', row: 'microsoft' })).toEqual({
      kind: 'starter',
      id: 'outlook',
    });
    expect(offerFound(all, { find: 'video calls', row: 'zoom' })).toEqual({
      kind: 'list',
      query: 'Zoom',
    });
  });

  it('a row with nothing to offer leaves the words to pick from everything', () => {
    expect(offerFound([ZOOM, GITHUB], { find: 'meetings', row: 'microsoft' })).toEqual({
      kind: 'list',
      query: 'meetings',
    });
    expect(offerFound([ZOOM], { find: 'fax', row: 'microsoft' })).toEqual({
      kind: 'list',
      query: 'fax',
    });
  });

  it('what is already on the page is not offered again', () => {
    const connected = [{ ...OUTLOOK, connected: true }, SHAREPOINT, TEAMS];
    expect(offerFound(connected, { find: 'outlook', row: 'microsoft' })).toEqual({
      kind: 'starter',
      id: 'sharepoint',
    });
  });
});

describe('more you can connect', () => {
  it('lists what is on offer and not a starter, in the catalog order', () => {
    expect(moreOffers(EVERYTHING).map((offer) => offer.entry.label)).toEqual(['Zoom', 'GitHub']);
  });

  it('leaves out what is added or connected', () => {
    const some = [
      { ...ZOOM, added: true },
      { ...GITHUB, connected: true },
      item('fabric', 'Fabric'),
    ];
    expect(moreOffers(some).map((offer) => offer.entry.label)).toEqual(['Fabric']);
  });

  it('a search narrows it by name or by what a person would type', () => {
    const more = moreOffers(EVERYTHING);
    const searched = fold([{ type: 'queryTyped', query: 'meetings' }]);
    expect(listedOffers(searched, more).map((offer) => offer.entry.label)).toEqual(['Zoom']);
    expect(listedOffers(initOffers(null), more)).toHaveLength(2);
  });

  it('opens searched for what the address carried', () => {
    expect(initOffers('git').query).toBe('git');
    expect(
      listedOffers(initOffers('git'), moreOffers(EVERYTHING)).map((offer) => offer.entry.label)
    ).toEqual(['GitHub']);
  });

  it('says so when the search finds nothing, and when there is nothing more to connect', () => {
    const more = moreOffers(EVERYTHING);
    expect(emptyNote(initOffers(null), more)).toBeNull();
    expect(emptyNote(fold([{ type: 'queryTyped', query: ' fax ' }]), more)).toBe(
      'Nothing matches “fax”.'
    );
    expect(emptyNote(initOffers(null), [])).toBe(
      'You have everything your organization offers on this page.'
    );
  });
});

describe('Connect', () => {
  it('adds the product to the page, and the page goes to its row', () => {
    expect(addRequestOf('jsm')).toEqual({
      method: 'PUT',
      url: '/api/connector-selections',
      body: { connector: 'jsm' },
    });
  });

  it('takes one press at a time', () => {
    const pressed = fold([{ type: 'connectPressed', offer: 'outlook' }]);
    expect(pressed.busy).toBe('outlook');
    expect(fold([{ type: 'connectPressed', offer: 'zoom' }], pressed)).toBe(pressed);
    expect(fold([{ type: 'connectDone' }], pressed).busy).toBeNull();
  });

  it('a refusal says why and leaves the search as it was; the next press clears it', () => {
    const refused = fold([
      { type: 'queryTyped', query: 'zo' },
      { type: 'connectPressed', offer: 'zoom' },
      { type: 'connectRefused', message: 'Zoom is not offered to you.' },
    ]);
    expect(refused).toEqual({ query: 'zo', busy: null, error: 'Zoom is not offered to you.' });
    expect(fold([{ type: 'connectPressed', offer: 'zoom' }], refused).error).toBeNull();
  });

  it('goes straight to the sign-in of a product that has one, else opens its row', () => {
    expect(afterConnect(OUTLOOK)).toEqual({ kind: 'signIn', address: '/api/microsoft/authorize' });
    expect(afterConnect(GITHUB)).toEqual({ kind: 'row', row: 'github' });
  });

  it('a starter of two products goes where its first missing one goes', () => {
    const [, both] = starterOffers(EVERYTHING);
    // Jira's own sign-in could not be gone to here, so its row opens.
    expect(afterConnect(both)).toEqual({ kind: 'row', row: 'jira' });
    const [half] = starterOffers([{ ...JIRA, connected: true }, JSM]);
    expect(afterConnect(half)).toEqual({ kind: 'signIn', address: '/api/atlassian-jsm/authorize' });
  });

  it('a row says what the person gets, not what the catalog tells an admin', () => {
    expect(benefitOfItem(ZOOM)).toMatch(/^Find what was said in a meeting/);
    // Nobody wrote a sentence for a server an admin added: its own words stand.
    expect(benefitOfItem(item('mcp-acme', 'Acme'))).toBe('Acme things.');
  });
});
