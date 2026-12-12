import type { StoredAgent } from '@/lib/agents/store';
import {
  accountChoices,
  errorLine,
  init,
  reducer,
  requestBody,
  type AccountsAction,
  type AccountsState,
} from './accounts.model';

const CATALOG = [
  { name: 'salesforce_get_record', connector: 'salesforce' },
  { name: 'mirth_list_channels', connector: 'mirth' },
  { name: 'card_create', connector: null },
];
const INSTANCES = {
  salesforce: [
    { key: 'salesforce:production', label: 'Salesforce · Production' },
    { key: 'salesforce:uat', label: 'Salesforce · UAT' },
  ],
  mirth: [{ key: 'mirth:east', label: 'Mirth Connect · East' }],
};
const ALL = ['salesforce:production', 'salesforce:uat'];

const AGENT: StoredAgent = {
  id: 'bot-1',
  name: 'One org bot',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nLook up the record.',
  tools: ['salesforce_get_record', 'mirth_list_channels'],
  revision: 1,
  llmModelId: null,
  enabled: true,
  guardrails: null,
  canAskQuestions: true,
  allowedActions: [],
  connectorInstances: [],
  teammates: [],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

function after(named: string[], ...actions: AccountsAction[]): AccountsState {
  return actions.reduce(reducer, init(named));
}

const untickUat: AccountsAction = { type: 'toggled', all: ALL, key: 'salesforce:uat', on: false };

describe('which servers, orgs and accounts a bot may reach', () => {
  it('offers a choice only where the owner can reach more than one of a connector it uses', () => {
    const choices = accountChoices(init([]), AGENT.tools, CATALOG, INSTANCES);
    expect(choices.map((choice) => choice.connector)).toEqual(['salesforce']);
    expect(accountChoices(init([]), ['card_create'], CATALOG, INSTANCES)).toEqual([]);
  });

  it('has every one ticked until one is unticked', () => {
    const [salesforce] = accountChoices(init([]), AGENT.tools, CATALOG, INSTANCES);
    expect(salesforce?.servers.map((server) => server.on)).toEqual([true, true]);
  });

  it('keeps the bot to what is left ticked, and sends the whole bot with it', () => {
    const state = after([], untickUat);
    expect(state.saving).toBe(true);
    const [salesforce] = accountChoices(state, AGENT.tools, CATALOG, INSTANCES);
    expect(salesforce?.servers.map((server) => [server.label, server.on])).toEqual([
      ['Salesforce · Production', true],
      ['Salesforce · UAT', false],
    ]);
    expect(requestBody(AGENT, state)).toMatchObject({
      name: 'One org bot',
      tools: ['salesforce_get_record', 'mirth_list_channels'],
      connectorInstances: ['salesforce:production'],
    });
  });

  it('names none again once every one is ticked, so one connected later is reached too', () => {
    const state = after(['salesforce:production'], {
      type: 'toggled',
      all: ALL,
      key: 'salesforce:uat',
      on: true,
    });
    expect(state.shown).toEqual([]);
  });

  it('will not untick the last one: none at all is not a choice', () => {
    const one = init(['salesforce:production']);
    expect(
      reducer(one, { type: 'toggled', all: ALL, key: 'salesforce:production', on: false })
    ).toBe(one);
  });

  it('takes one change at a time', () => {
    const saving = after([], untickUat);
    expect(
      reducer(saving, { type: 'toggled', all: ALL, key: 'salesforce:production', on: false })
    ).toBe(saving);
  });

  it('goes back to what is stored when the save is refused, and says why', () => {
    const state = after([], untickUat, { type: 'failed', message: 'It is not yours to change.' });
    expect(state.shown).toEqual([]);
    expect(errorLine(state)).toBe('It is not yours to change. Nothing was changed.');
  });

  it('keeps the change once saved', () => {
    const state = after([], untickUat, { type: 'saved' });
    expect(state.saved).toEqual(['salesforce:production']);
    expect(state.saving).toBe(false);
  });
});
