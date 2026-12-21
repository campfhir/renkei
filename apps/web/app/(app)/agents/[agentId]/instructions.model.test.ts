import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  canSave,
  errorLine,
  instructionsOf,
  partsOf,
  reducer,
  requestBody,
  sectionsOf,
  type InstructionsAction,
  type InstructionsState,
} from './instructions.model';

const STORED = '## Goal\n\nSort the mail.\n\n## Steps\n\n1. Read it.\n2. File it.';

const AGENT: StoredAgent = {
  id: 'bot-1',
  name: 'Inbox helper',
  description: null,
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: STORED,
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

function after(...actions: InstructionsAction[]): InstructionsState {
  return actions.reduce(reducer, INITIAL);
}

const editGoal: InstructionsAction = { type: 'editStarted', index: 0, body: 'Sort the mail.' };
const typeGoal: InstructionsAction = { type: 'typed', index: 0, body: 'Sort and answer.' };

describe('a bot’s instructions, in parts', () => {
  it('are split at their headings', () => {
    expect(sectionsOf(STORED)).toEqual([
      { heading: 'Goal', body: 'Sort the mail.' },
      { heading: 'Steps', body: '1. Read it.\n2. File it.' },
    ]);
  });

  it('keep what comes before the first heading as a part of its own', () => {
    expect(sectionsOf('Be brief.\n\n## Goal\n\nSort.')).toEqual([
      { heading: null, body: 'Be brief.' },
      { heading: 'Goal', body: 'Sort.' },
    ]);
  });

  it('go back together as they came apart', () => {
    expect(instructionsOf(sectionsOf(STORED))).toBe(STORED);
  });

  it('are nothing when empty', () => {
    expect(sectionsOf('  \n')).toEqual([]);
  });
});

describe('editing a part in place', () => {
  it('turns that part into a box and leaves the others as they are', () => {
    expect(after(editGoal).open).toEqual({ 0: 'Sort the mail.' });
  });

  it('gives a bot with no instructions one part to write in', () => {
    expect(partsOf('')).toEqual([{ heading: null, body: '' }]);
  });

  it('cannot be saved until the part is different', () => {
    expect(canSave(after(editGoal), STORED, 0)).toBe(false);
    expect(canSave(after(editGoal, typeGoal), STORED, 0)).toBe(true);
    // Another part's Save is not there: it is not open.
    expect(canSave(after(editGoal, typeGoal), STORED, 1)).toBe(false);
  });

  it('can empty one part, but not the whole of the instructions', () => {
    expect(canSave(after(editGoal, { type: 'typed', index: 0, body: '' }), STORED, 0)).toBe(true);
    const blank = after(
      { type: 'editStarted', index: 0, body: 'x' },
      { type: 'typed', index: 0, body: ' ' }
    );
    expect(canSave(blank, 'x', 0)).toBe(false);
  });

  it('sends the bot with exactly what was typed in that part, and asks for a new summary', () => {
    expect(requestBody(AGENT, after(editGoal, typeGoal), 0)).toMatchObject({
      name: 'Inbox helper',
      tools: ['outlook_list_messages'],
      instructions: '## Goal\n\nSort and answer.\n\n## Steps\n\n1. Read it.\n2. File it.',
      refreshDescription: true,
    });
  });

  it('saves one part and leaves another open as typed', () => {
    const state = after(
      editGoal,
      typeGoal,
      { type: 'editStarted', index: 1, body: '1. Read it.\n2. File it.' },
      { type: 'typed', index: 1, body: '1. Read it.' },
      { type: 'saveStarted', index: 0 }
    );
    // The other part's typing is not in this save.
    expect(requestBody(AGENT, state, 0)?.instructions).toBe(
      '## Goal\n\nSort and answer.\n\n## Steps\n\n1. Read it.\n2. File it.'
    );
    expect(reducer(state, { type: 'saved' })).toEqual({
      open: { 1: '1. Read it.' },
      saving: null,
      error: null,
    });
  });

  it('writes the first part of a bot that had none', () => {
    const empty = { ...AGENT, instructions: '' };
    const state = after(
      { type: 'editStarted', index: 0, body: '' },
      { type: 'typed', index: 0, body: 'Sort the mail.' }
    );
    expect(canSave(state, '', 0)).toBe(true);
    expect(requestBody(empty, state, 0)?.instructions).toBe('Sort the mail.');
  });

  it('keeps the box as typed when the save is refused, and says why under it', () => {
    const state = after(
      editGoal,
      typeGoal,
      { type: 'saveStarted', index: 0 },
      { type: 'saveFailed', message: 'The instructions are too long.' }
    );
    expect(state.open[0]).toBe('Sort and answer.');
    expect(errorLine(state, 0)).toBe('The instructions are too long. Nothing was changed.');
    expect(errorLine(state, 1)).toBeNull();
  });

  it('drops what was typed on Cancel', () => {
    expect(after(editGoal, typeGoal, { type: 'cancelled', index: 0 })).toEqual(INITIAL);
  });

  it('holds still while its save is on its way', () => {
    const saving = after(editGoal, typeGoal, { type: 'saveStarted', index: 0 });
    expect(reducer(saving, { type: 'cancelled', index: 0 })).toBe(saving);
    expect(reducer(saving, { type: 'typed', index: 0, body: 'x' })).toBe(saving);
    expect(canSave(saving, STORED, 0)).toBe(false);
  });
});
