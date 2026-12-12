import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  canSave,
  errorLine,
  reducer,
  requestBody,
  type GuardrailsAction,
  type GuardrailsState,
} from './guardrails.model';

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
  guardrails: 'Never delete mail.',
  canAskQuestions: true,
  allowedActions: [],
  connectorInstances: [],
  teammates: [],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [],
};

function after(...actions: GuardrailsAction[]): GuardrailsState {
  return actions.reduce(reducer, INITIAL);
}

const editing: GuardrailsAction = { type: 'editStarted', guardrails: 'Never delete mail.' };

describe('a bot’s guardrails, changed in place', () => {
  it('open on the rules it has, or an empty box when it has none', () => {
    expect(after(editing).typed).toBe('Never delete mail.');
    expect(after({ type: 'editStarted', guardrails: null }).typed).toBe('');
  });

  it('cannot be saved until they say something different', () => {
    expect(canSave(after(editing), 'Never delete mail.')).toBe(false);
    expect(
      canSave(after(editing, { type: 'typed', text: 'Never delete mail. ' }), 'Never delete mail.')
    ).toBe(false);
    expect(
      canSave(after(editing, { type: 'typed', text: 'Draft only.' }), 'Never delete mail.')
    ).toBe(true);
  });

  it('send the bot as it stands with the new rules', () => {
    expect(
      requestBody(AGENT, after(editing, { type: 'typed', text: ' Draft only. ' }))
    ).toMatchObject({
      instructions: '## Goal\n\nSort the mail.',
      guardrails: 'Draft only.',
    });
  });

  it('are none at all when the box is emptied', () => {
    const emptied = after(editing, { type: 'typed', text: '  ' });
    expect(canSave(emptied, 'Never delete mail.')).toBe(true);
    expect(requestBody(AGENT, emptied)?.guardrails).toBeNull();
  });

  it('stay as typed when the save is refused, and say why', () => {
    const state = after(
      editing,
      { type: 'typed', text: 'Draft only.' },
      { type: 'saveStarted' },
      { type: 'saveFailed', message: 'They are too long.' }
    );
    expect(state.typed).toBe('Draft only.');
    expect(errorLine(state)).toBe('They are too long. Nothing was changed.');
  });

  it('are shown again once saved, or on Cancel', () => {
    expect(
      after(
        editing,
        { type: 'typed', text: 'Draft only.' },
        { type: 'saveStarted' },
        { type: 'saved' }
      )
    ).toEqual(INITIAL);
    expect(after(editing, { type: 'cancelled' })).toEqual(INITIAL);
  });
});
