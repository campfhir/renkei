import type { StoredAgent } from '@/lib/agents/store';
import {
  botsToFollow,
  canSave,
  cardLine,
  errorLine,
  init,
  openWatches,
  reducer,
  requestBody,
  systemCard,
  watchCards,
  watchLine,
  watchableEvents,
  type WatchContext,
  type WatchesAction,
  type WatchesState,
} from './watches.model';

type Trigger = StoredAgent['triggers'][number];

function trigger(id: string, draft: Trigger['draft'], over: Partial<Trigger> = {}): Trigger {
  return {
    id,
    draft,
    enabled: true,
    lastFiredAt: null,
    lastError: null,
    nextRunAt: null,
    keyHint: null,
    ...over,
  };
}

const MAIL = trigger('t-mail', { kind: 'event', eventId: 'microsoft/mail.received' });
const DAILY = trigger('t-daily', {
  kind: 'schedule',
  recurrences: [{ every: 'day', at: '09:00' }],
  timezone: 'UTC',
});

const OTHERS = [
  { id: 'b-sorter', name: 'Sorter' },
  { id: 'b-filer', name: 'Filer' },
];

const CONTEXT: WatchContext = {
  connectors: ['microsoft', 'zoom'],
  others: OTHERS,
  organization: false,
  catalog: [
    { capabilityKey: 'microsoft', label: 'Outlook' },
    { capabilityKey: 'zoom', label: 'Zoom' },
    { capabilityKey: 'webex', label: 'Webex' },
  ],
};

function agentWith(triggers: Trigger[]): StoredAgent {
  return {
    id: 'bot-1',
    name: 'Inbox helper',
    description: null,
    descriptionStatus: 'ready',
    reviewNotes: null,
    instructions: '## Goal\n\nSort the mail.',
    tools: ['outlook_list_messages'],
    revision: 3,
    llmModelId: null,
    enabled: true,
    guardrails: null,
    canAskQuestions: true,
    allowedActions: [],
    connectorInstances: [],
    teammates: [],
    triggers,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
  };
}

function after(triggers: Trigger[], ...actions: WatchesAction[]): WatchesState {
  return actions.reduce(reducer, init(triggers));
}

const OUTLOOK = { kind: 'connector', connector: 'microsoft' } as const;

describe('the cards', () => {
  it('are a connector for each the owner can use, then the clock and another bot', () => {
    expect(watchCards(init([]), CONTEXT).map((card) => card.title)).toEqual([
      'Outlook',
      'Zoom',
      'The clock',
      'Another bot',
    ]);
  });

  it('say whether the bot is watching there, and what for', () => {
    const cards = watchCards(init([MAIL, DAILY]), CONTEXT);
    expect(cards.map((card) => [card.title, card.watching])).toEqual([
      ['Outlook', true],
      ['Zoom', false],
      ['The clock', true],
      ['Another bot', false],
    ]);
    expect(cardLine(cards[0]!)).toBe('An email arrives');
    expect(cardLine(cards[1]!)).toBe('Not watching');
  });

  it('say how a watch is narrowed', () => {
    const narrowed = trigger('t', {
      kind: 'event',
      eventId: 'microsoft/mail.received',
      match: { fromDomain: 'acme.com' },
    });
    const [outlook] = watchCards(init([narrowed]), CONTEXT);
    expect(outlook?.lines[0]).toMatch(/^An email arrives, only .*acme\.com/);
  });

  it('keep a watch that is switched off, and say so', () => {
    const [outlook] = watchCards(init([{ ...MAIL, enabled: false }]), CONTEXT);
    expect(outlook?.watching).toBe(false);
    expect(cardLine(outlook!)).toBe('Not watching. What it watched is kept, switched off.');
  });

  it('still show a connector the owner has disconnected while the bot watches it', () => {
    const webex = trigger('t-w', { kind: 'event', eventId: 'webex/message.received' });
    expect(watchCards(init([webex]), CONTEXT).map((card) => card.title)).toContain('Webex');
    expect(watchCards(init([]), CONTEXT).map((card) => card.title)).not.toContain('Webex');
  });

  it('show why a watch last failed to start the bot', () => {
    const [outlook] = watchCards(init([{ ...MAIL, lastError: 'The mailbox said no.' }]), CONTEXT);
    expect(outlook?.problem).toBe('The mailbox said no.');
  });

  it('leave the connectors out for the organization’s bot', () => {
    expect(
      watchCards(init([]), { ...CONTEXT, organization: true }).map((card) => card.title)
    ).toEqual(['The clock', 'Another bot']);
  });

  it('keep another system off the cards, as a line of its own', () => {
    const way = trigger('t-api', { kind: 'api', inputs: [{ name: 'ticket', label: 'ticket' }] });
    const system = systemCard(init([way]), CONTEXT);
    expect(system.watching).toBe(true);
    expect(system.lines).toEqual(['Sends it ticket']);
  });
});

describe('a watch in a few words', () => {
  const watch = (draft: Trigger['draft']) => init([trigger('t', draft)]).saved[0]!;

  it('names the bot it follows', () => {
    expect(watchLine(watch({ kind: 'agent', callerAgentId: 'b-sorter' }), OTHERS)).toBe(
      'After Sorter finishes'
    );
    expect(watchLine(watch({ kind: 'agent', callerAgentId: 'gone' }), OTHERS)).toBe(
      'After a bot that is gone finishes'
    );
  });

  it('says another system sends a request when it names no inputs', () => {
    expect(watchLine(watch({ kind: 'api', inputs: [] }), OTHERS)).toBe('Sends it a request');
  });
});

describe('an opened connector', () => {
  it('lists what can be watched there, with a switch each', () => {
    const state = after([MAIL], { type: 'opened', source: OUTLOOK });
    expect(watchableEvents(state).map((event) => [event.label, event.on])).toEqual([
      ['An email arrives', true],
    ]);
  });

  it('makes a watch when a switch goes on for the first time', () => {
    const state = after(
      [],
      { type: 'opened', source: OUTLOOK },
      { type: 'eventSwitched', eventId: 'microsoft/mail.received', on: true, key: 'new-1' }
    );
    expect(watchableEvents(state)[0]?.on).toBe(true);
    expect(requestBody(agentWith([]), state).triggers).toEqual([
      { draft: { kind: 'event', eventId: 'microsoft/mail.received' }, enabled: true },
    ]);
  });

  it('keeps a watch and its criteria when its switch goes off', () => {
    const narrowed = trigger('t', {
      kind: 'event',
      eventId: 'microsoft/mail.received',
      match: { fromDomain: 'acme.com' },
    });
    const state = after(
      [narrowed],
      { type: 'opened', source: OUTLOOK },
      { type: 'eventSwitched', eventId: 'microsoft/mail.received', on: false, key: 'unused' }
    );
    expect(requestBody(agentWith([narrowed]), state).triggers).toEqual([
      { id: 't', draft: narrowed.draft, enabled: false },
    ]);
  });

  it('does nothing when a switch that was never on goes off', () => {
    const opened = after([], { type: 'opened', source: OUTLOOK });
    expect(
      reducer(opened, {
        type: 'eventSwitched',
        eventId: 'microsoft/mail.received',
        on: false,
        key: 'k',
      })
    ).toBe(opened);
  });

  it('sends the criteria a person sets', () => {
    const state = after(
      [MAIL],
      { type: 'opened', source: OUTLOOK },
      {
        type: 'changed',
        key: 't-mail',
        draft: {
          kind: 'event',
          eventId: 'microsoft/mail.received',
          match: { fromDomain: 'acme.com' },
        },
      }
    );
    expect(requestBody(agentWith([MAIL]), state).triggers[0]?.draft).toEqual({
      kind: 'event',
      eventId: 'microsoft/mail.received',
      match: { fromDomain: 'acme.com' },
    });
  });

  it('leaves every other watch as it was', () => {
    const state = after(
      [MAIL, DAILY],
      { type: 'opened', source: OUTLOOK },
      { type: 'eventSwitched', eventId: 'microsoft/mail.received', on: false, key: 'k' }
    );
    expect(requestBody(agentWith([MAIL, DAILY]), state).triggers[1]).toEqual({
      id: 't-daily',
      draft: DAILY.draft,
      enabled: true,
    });
  });
});

describe('the clock, another bot and another system', () => {
  it('list their own watches when opened', () => {
    const state = after([MAIL, DAILY], { type: 'opened', source: { kind: 'clock' } });
    expect(openWatches(state).map((watch) => watch.key)).toEqual(['t-daily']);
  });

  it('take a schedule off altogether', () => {
    const state = after(
      [MAIL, DAILY],
      { type: 'opened', source: { kind: 'clock' } },
      { type: 'removed', key: 't-daily' }
    );
    expect(requestBody(agentWith([MAIL, DAILY]), state).triggers.map((each) => each.id)).toEqual([
      't-mail',
    ]);
  });

  it('offer only the bots it does not follow yet', () => {
    const state = after(
      [],
      { type: 'opened', source: { kind: 'bot' } },
      { type: 'added', key: 'n', draft: { kind: 'agent', callerAgentId: 'b-sorter' } }
    );
    expect(botsToFollow(state, OTHERS)).toEqual([{ id: 'b-filer', name: 'Filer' }]);
  });
});

describe('saving', () => {
  const switchedOff: WatchesAction[] = [
    { type: 'opened', source: OUTLOOK },
    { type: 'eventSwitched', eventId: 'microsoft/mail.received', on: false, key: 'k' },
  ];

  it('is off until something in the opened card changed', () => {
    expect(canSave(after([MAIL], { type: 'opened', source: OUTLOOK }))).toBe(false);
    expect(canSave(after([MAIL], ...switchedOff))).toBe(true);
  });

  it('is off again when the change is undone', () => {
    const state = after([MAIL], ...switchedOff, {
      type: 'eventSwitched',
      eventId: 'microsoft/mail.received',
      on: true,
      key: 'k',
    });
    expect(canSave(state)).toBe(false);
  });

  it('holds the card still while a save is on its way', () => {
    const saving = after([MAIL], ...switchedOff, { type: 'saveStarted' });
    expect(saving.saving).toBe(true);
    expect(canSave(saving)).toBe(false);
    expect(reducer(saving, { type: 'closed' })).toBe(saving);
    expect(
      reducer(saving, {
        type: 'eventSwitched',
        eventId: 'microsoft/mail.received',
        on: true,
        key: 'k',
      })
    ).toBe(saving);
  });

  it('closes the card on what was sent', () => {
    const state = after(
      [MAIL],
      ...switchedOff,
      { type: 'saveStarted' },
      { type: 'saved', keys: [] }
    );
    expect(state.open).toBeNull();
    expect(watchCards(state, CONTEXT)[0]?.watching).toBe(false);
  });

  it('keeps a refused save open as it was, and says why', () => {
    const state = after(
      [MAIL],
      ...switchedOff,
      { type: 'saveStarted' },
      {
        type: 'saveFailed',
        message: 'A schedule needs at least one rule.',
      }
    );
    expect(state.open).not.toBeNull();
    expect(watchableEvents(state)[0]?.on).toBe(false);
    expect(errorLine(state)).toBe('A schedule needs at least one rule. Nothing was changed.');
    expect(watchCards(state, CONTEXT)[0]?.watching).toBe(true);
  });

  it('drops what was changed when the card is closed without saving', () => {
    const state = after([MAIL], ...switchedOff, { type: 'closed' });
    expect(watchCards(state, CONTEXT)[0]?.watching).toBe(true);
  });

  it('shows a key made for another system until it is taken', () => {
    const state = after(
      [],
      { type: 'opened', source: { kind: 'system' } },
      { type: 'added', key: 'n', draft: { kind: 'api', inputs: [] } },
      { type: 'saveStarted' },
      { type: 'saved', keys: [{ triggerId: 't-new', key: 'rk_secret' }] }
    );
    expect(state.keys).toEqual([{ triggerId: 't-new', key: 'rk_secret' }]);
    expect(reducer(state, { type: 'keysTaken' }).keys).toEqual([]);
  });

  it('takes the stored watches, with their new ids, when the page reads the bot again', () => {
    const state = after(
      [],
      { type: 'opened', source: OUTLOOK },
      { type: 'eventSwitched', eventId: 'microsoft/mail.received', on: true, key: 'new-1' },
      { type: 'saveStarted' },
      { type: 'saved', keys: [] },
      { type: 'reloaded', triggers: [MAIL] }
    );
    expect(state.saved.map((watch) => watch.id)).toEqual(['t-mail']);
  });

  it('does not disturb an opened card when the page reads the bot again', () => {
    const opened = after([MAIL], ...switchedOff);
    expect(reducer(opened, { type: 'reloaded', triggers: [MAIL] })).toBe(opened);
  });
});
