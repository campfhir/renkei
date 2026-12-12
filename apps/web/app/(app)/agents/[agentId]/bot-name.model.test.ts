import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  canSave,
  errorLine,
  reducer,
  requestBody,
  type NameAction,
  type NameState,
} from './bot-name.model';

const AGENT: StoredAgent = {
  id: 'bot-1',
  name: 'Inbox helper',
  description: null,
  descriptionStatus: 'ok',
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
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

function after(...actions: NameAction[]): NameState {
  return actions.reduce(reducer, INITIAL);
}

const editing: NameAction = { type: 'editStarted', name: 'Inbox helper' };

describe('renaming a bot where its name is shown', () => {
  it('opens on the name it has', () => {
    expect(after(editing).typed).toBe('Inbox helper');
  });

  it('cannot be saved as the same name, an empty one or one too long', () => {
    expect(canSave(after(editing), 'Inbox helper')).toBe(false);
    expect(canSave(after(editing, { type: 'typed', name: '  ' }), 'Inbox helper')).toBe(false);
    expect(canSave(after(editing, { type: 'typed', name: 'x'.repeat(201) }), 'Inbox helper')).toBe(
      false
    );
    expect(canSave(after(editing, { type: 'typed', name: 'Mail sorter' }), 'Inbox helper')).toBe(
      true
    );
  });

  it('sends the bot as it stands with the new name, trimmed', () => {
    const body = requestBody(AGENT, after(editing, { type: 'typed', name: ' Mail sorter ' }));
    expect(body).toMatchObject({
      name: 'Mail sorter',
      instructions: '## Goal\n\nSort the mail.',
      tools: ['outlook_list_messages'],
    });
  });

  it('keeps what was typed when the name is taken, and says so', () => {
    const state = after(
      editing,
      { type: 'typed', name: 'Mail sorter' },
      { type: 'saveStarted' },
      { type: 'saveFailed', message: 'You already have a bot with this name.' }
    );
    expect(state.typed).toBe('Mail sorter');
    expect(errorLine(state)).toBe(
      'You already have a bot with this name. Its name was not changed.'
    );
  });

  it('shows the name again once saved, or on Cancel', () => {
    expect(
      after(
        editing,
        { type: 'typed', name: 'Mail sorter' },
        { type: 'saveStarted' },
        { type: 'saved' }
      )
    ).toEqual(INITIAL);
    expect(after(editing, { type: 'typed', name: 'Mail sorter' }, { type: 'cancelled' })).toEqual(
      INITIAL
    );
  });
});
