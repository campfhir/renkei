/**
 * What the Connectors page offers a person to connect: the three most
 * people start with, the rest under a search, and what Connect sends.
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import {
  addRequestOf,
  emptyNote,
  initOffers,
  listedOffers,
  moreOffers,
  offersReducer,
  rowAddressOf,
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
  where: Partial<Pick<CatalogItem, 'added' | 'connected' | 'row'>> & { keywords?: string[] } = {}
): CatalogItem {
  return {
    entry: entry(capabilityKey, label, where.keywords),
    added: where.added ?? false,
    connected: where.connected ?? false,
    row: where.row ?? capabilityKey,
  };
}

const OUTLOOK = item('microsoft', 'Outlook', { row: 'microsoft', keywords: ['email'] });
const SHAREPOINT = item('sharepoint', 'SharePoint', { row: 'microsoft' });
const JIRA = item('jira', 'Jira', { keywords: ['tickets'] });
const JSM = item('jsm', 'Jira Service Management', { keywords: ['tickets'] });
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
    expect(rowAddressOf('microsoft')).toBe('/connectors#connector-microsoft');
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
});
