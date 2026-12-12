import type { StoredAgent } from '@/lib/agents/store';
import {
  canAdd,
  errorLine,
  init,
  offered,
  reducer,
  requestBody,
  teammatesOf,
  type WorksWithAction,
  type WorksWithState,
} from './works-with.model';

const AGENT: StoredAgent = {
  id: 'follow-ups',
  name: 'Meeting follow-ups',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nDraft a follow-up after each meeting.',
  tools: ['zoom_list_meetings', 'outlook_send_mail'],
  revision: 3,
  llmModelId: 'model-1',
  enabled: true,
  guardrails: 'Ask before sending.',
  canAskQuestions: true,
  allowedActions: [],
  connectorInstances: ['mirth:east'],
  teammates: ['prep'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

const OTHERS = [
  { id: 'board', name: 'Board watcher' },
  { id: 'mail', name: 'Morning mail' },
  { id: 'prep', name: 'Meeting prep' },
];

const after = (...actions: WorksWithAction[]): WorksWithState =>
  actions.reduce(reducer, init(AGENT.teammates));
const names = (bots: { name: string }[]) => bots.map((bot) => bot.name);

describe('who a bot works with', () => {
  it('opens on its teammates, with the rest of the owner’s bots to add', () => {
    const state = after();
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep']);
    expect(names(offered(state, OTHERS))).toEqual(['Board watcher', 'Morning mail']);
    expect(canAdd(state, OTHERS)).toBe(true);
    expect(errorLine(state)).toBeNull();
  });

  it('adding a bot shows it at once, after the others, and closes the list', () => {
    const state = after({ type: 'openPicker' }, { type: 'add', id: 'board' });
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep', 'Board watcher']);
    expect(names(offered(state, OTHERS))).toEqual(['Morning mail']);
    expect(state.picking).toBe(false);
    expect(state.saving).toBe(true);
  });

  it('the save sends the whole bot with its teammates replaced', () => {
    const body = requestBody(AGENT, after({ type: 'add', id: 'board' }), OTHERS);
    expect(body.teammates).toEqual(['prep', 'board']);
    expect(body.name).toBe('Meeting follow-ups');
    expect(body.tools).toEqual(['zoom_list_meetings', 'outlook_send_mail']);
    expect(body.guardrails).toBe('Ask before sending.');
    expect(body.connectorInstances).toEqual(['mirth:east']);
    expect(body.enabled).toBe(true);
  });

  it('taking a bot off shows it gone and sends the rest', () => {
    const state = after({ type: 'remove', id: 'prep' });
    expect(teammatesOf(state, OTHERS)).toEqual([]);
    expect(names(offered(state, OTHERS))).toEqual([
      'Board watcher',
      'Morning mail',
      'Meeting prep',
    ]);
    expect(requestBody(AGENT, state, OTHERS).teammates).toEqual([]);
  });

  it('nothing else can be changed while a save is on its way', () => {
    const saving = after({ type: 'add', id: 'board' });
    expect(canAdd(saving, OTHERS)).toBe(false);
    expect(reducer(saving, { type: 'remove', id: 'prep' })).toBe(saving);
    expect(reducer(saving, { type: 'add', id: 'mail' })).toBe(saving);
    expect(reducer(saving, { type: 'openPicker' })).toBe(saving);
  });

  it('a save that went through leaves the change and lets the next one start', () => {
    const state = after({ type: 'add', id: 'board' }, { type: 'saved' });
    expect(state.saving).toBe(false);
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep', 'Board watcher']);
    expect(names(teammatesOf(reducer(state, { type: 'remove', id: 'prep' }), OTHERS))).toEqual([
      'Board watcher',
    ]);
  });

  it('a refused save puts the card back as it was stored and shows why', () => {
    const state = after(
      { type: 'add', id: 'board' },
      { type: 'failed', message: 'Could not reach the server.' }
    );
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep']);
    expect(names(offered(state, OTHERS))).toEqual(['Board watcher', 'Morning mail']);
    expect(state.saving).toBe(false);
    expect(errorLine(state)).toBe('Could not reach the server. Nothing was changed.');
  });

  it('a refused removal puts the bot back', () => {
    const state = after({ type: 'remove', id: 'prep' }, { type: 'failed', message: 'No.' });
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep']);
  });

  it('the next change clears the last refusal', () => {
    const state = after(
      { type: 'add', id: 'board' },
      { type: 'failed', message: 'No.' },
      { type: 'add', id: 'mail' }
    );
    expect(errorLine(state)).toBeNull();
  });

  it('a bot is a teammate once, and taking off one that is not there does nothing', () => {
    const state = after();
    expect(reducer(state, { type: 'add', id: 'prep' })).toBe(state);
    expect(reducer(state, { type: 'remove', id: 'board' })).toBe(state);
  });

  it('with every other bot chosen there is nothing left to add', () => {
    const state = after(
      { type: 'add', id: 'board' },
      { type: 'saved' },
      { type: 'add', id: 'mail' },
      { type: 'saved' }
    );
    expect(offered(state, OTHERS)).toEqual([]);
    expect(canAdd(state, OTHERS)).toBe(false);
  });

  it('a teammate the owner no longer has is not shown and not sent again', () => {
    const state = reducer(init(['gone', 'prep']), { type: 'add', id: 'board' });
    expect(names(teammatesOf(state, OTHERS))).toEqual(['Meeting prep', 'Board watcher']);
    expect(requestBody(AGENT, state, OTHERS).teammates).toEqual(['prep', 'board']);
  });

  it('the list of bots opens and closes', () => {
    expect(after({ type: 'openPicker' }).picking).toBe(true);
    expect(after({ type: 'openPicker' }, { type: 'closePicker' }).picking).toBe(false);
  });
});
