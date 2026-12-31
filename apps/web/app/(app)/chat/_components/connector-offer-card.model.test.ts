import type { ConnectorOffer } from '@/lib/chat/connector-offer';
import {
  actionLabel,
  connectStep,
  continueMessage,
  initOfferCard,
  loadRequestOf,
  offerCardReducer,
  offerRows,
  offersOf,
  showsCard,
  showsContinue,
  turnOnRequestOf,
  type OfferCardAction,
} from './connector-offer-card.model';

const CHAT = '0b0f6a52-7c7e-4e0c-9f0e-2f1d5a3b9c11';

const offer = (key: string, state: ConnectorOffer['state'], more = {}): ConnectorOffer => ({
  key,
  label: key === 'microsoft' ? 'Outlook' : 'Jira',
  benefit: 'What it is for.',
  state,
  signIn: null,
  row: key,
  ...more,
});

const after = (...actions: OfferCardAction[]) => actions.reduce(offerCardReducer, initOfferCard());

const request = { connectors: ['jira', 'microsoft'] };

describe('what the card offers', () => {
  it('shows nothing until the server has said where each stands', () => {
    expect(offerRows(initOfferCard(), request, true)).toEqual([]);
  });

  it('offers Connect for one not connected and Turn on for one switched off', () => {
    const state = after({
      type: 'loaded',
      offers: [offer('microsoft', 'off'), offer('jira', 'connect')],
    });
    expect(offerRows(state, request, true).map((row) => [row.key, row.action])).toEqual([
      ['jira', 'connect'],
      ['microsoft', 'turnOn'],
    ]);
    expect(actionLabel('connect')).toBe('Connect');
    expect(actionLabel('turnOn')).toBe('Turn on');
  });

  it('says a connector that is on is on, with no button', () => {
    const state = after({ type: 'loaded', offers: [offer('jira', 'on')] });
    expect(offerRows(state, request, true)).toEqual([
      expect.objectContaining({ key: 'jira', on: true, action: null }),
    ]);
  });

  it('leaves out one the organization no longer offers', () => {
    const state = after({ type: 'loaded', offers: [offer('jira', 'connect')] });
    expect(offerRows(state, request, true).map((row) => row.key)).toEqual(['jira']);
  });

  it('draws no card for someone who is offered none of it', () => {
    expect(showsCard(initOfferCard(), request)).toBe(true);
    expect(showsCard(after({ type: 'loaded', offers: [] }), request)).toBe(false);
    expect(showsCard(after({ type: 'loaded', offers: [offer('jira', 'connect')] }), request)).toBe(
      true
    );
    expect(showsCard(after({ type: 'loadFailed' }), request)).toBe(true);
  });

  it('says so when where they stand could not be loaded', () => {
    expect(after({ type: 'loadFailed' }).error).toMatch(/could not be loaded/);
  });
});

describe('Turn on', () => {
  const loaded: OfferCardAction = {
    type: 'loaded',
    offers: [offer('jira', 'off'), offer('microsoft', 'off')],
  };

  it('sends the one connector to the chat', () => {
    expect(turnOnRequestOf(CHAT, 'jira')).toEqual({
      method: 'POST',
      url: `/api/chat/chats/${CHAT}/connector-offers`,
      body: { connectors: ['jira'] },
    });
  });

  it('keeps every button off while one press is unanswered', () => {
    const state = after(
      loaded,
      { type: 'pressed', key: 'jira' },
      { type: 'pressed', key: 'microsoft' }
    );
    expect(state.busy).toBe('jira');
  });

  it('marks the one switched on and leaves the other as it stood', () => {
    const state = after(
      loaded,
      { type: 'pressed', key: 'jira' },
      { type: 'switchedOn', offers: [offer('jira', 'on')] }
    );
    expect(state.busy).toBeNull();
    expect(offerRows(state, request, true).map((row) => row.on)).toEqual([true, false]);
  });

  it('a refused press keeps the offer and shows why', () => {
    const state = after(
      loaded,
      { type: 'pressed', key: 'jira' },
      { type: 'refused', message: 'Could not save' }
    );
    expect(state.error).toBe('Could not save');
    expect(state.busy).toBeNull();
    expect(offerRows(state, request, true)[0].action).toBe('turnOn');
  });
});

describe('Connect', () => {
  it('goes to the sign-in and comes back to this chat, naming what the card offered', () => {
    expect(
      connectStep(offer('jira', 'connect', { signIn: '/api/mcp/authorize' }), CHAT, request)
    ).toEqual({
      kind: 'signIn',
      address: '/api/mcp/authorize',
      back: `/chat/${CHAT}?offered=jira%2Cmicrosoft`,
    });
  });

  it('opens the row on the Connectors page for one with no sign-in of its own', () => {
    const step = connectStep(offer('fileshares', 'connect'), CHAT, request);
    expect(step.kind).toBe('row');
    const url = new URL(step.address, 'http://renkei.invalid');
    expect(url.pathname).toBe('/preferences/connectors');
    expect(url.hash).toBe('#connector-fileshares');
    expect(url.searchParams.get('find')).toBe('fileshares');
    expect(url.searchParams.get('back')).toBe(`/chat/${CHAT}?offered=jira%2Cmicrosoft`);
  });
});

describe('Continue', () => {
  const allOn = after({ type: 'loaded', offers: [offer('jira', 'on'), offer('microsoft', 'on')] });

  it('is offered once everything the card offered is on', () => {
    expect(showsContinue(allOn, request, { canAct: true, waiting: true })).toBe(true);
    expect(continueMessage(allOn, request)).toBe(
      'Jira and Outlook are on in this chat now. Please continue.'
    );
  });

  it('is not offered while one is still to connect', () => {
    const state = after({
      type: 'loaded',
      offers: [offer('jira', 'on'), offer('microsoft', 'connect')],
    });
    expect(showsContinue(state, request, { canAct: true, waiting: true })).toBe(false);
  });

  it('is not offered once the conversation has moved on', () => {
    expect(showsContinue(allOn, request, { canAct: true, waiting: false })).toBe(false);
  });

  it('is not offered to someone who cannot send in this chat', () => {
    expect(showsContinue(allOn, request, { canAct: false, waiting: true })).toBe(false);
    expect(
      offerRows(after({ type: 'loaded', offers: [offer('jira', 'off')] }), request, false)[0].action
    ).toBeNull();
  });
});

describe('the route’s answer', () => {
  it('asks for the offered keys', () => {
    expect(loadRequestOf(CHAT, request).url).toBe(
      `/api/chat/chats/${CHAT}/connector-offers?keys=jira%2Cmicrosoft`
    );
  });

  it('reads offers and drops what is not one', () => {
    expect(
      offersOf({
        offers: [
          { key: 'jira', label: 'Jira', benefit: 'b', state: 'off', signIn: null, row: 'jira' },
          { key: 'x', label: 'X', state: 'elsewhere' },
          'nonsense',
        ],
      })
    ).toEqual([
      { key: 'jira', label: 'Jira', benefit: 'b', state: 'off', signIn: null, row: 'jira' },
    ]);
    expect(offersOf({ error: 'no' })).toBeNull();
  });
});
