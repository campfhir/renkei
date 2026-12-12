import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  canSave,
  errorLine,
  instructionsOf,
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

const editing: InstructionsAction = { type: 'editStarted', instructions: STORED };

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

describe('editing them in place', () => {
  it('turns each part into a box, under its heading', () => {
    expect(after(editing).editing?.map((section) => section.heading)).toEqual(['Goal', 'Steps']);
  });

  it('gives a bot with no instructions one box to write in', () => {
    expect(after({ type: 'editStarted', instructions: '' }).editing).toEqual([
      { heading: null, body: '' },
    ]);
  });

  it('cannot be saved until something is different', () => {
    expect(canSave(after(editing), STORED)).toBe(false);
    expect(
      canSave(after(editing, { type: 'typed', index: 0, body: 'Sort and answer.' }), STORED)
    ).toBe(true);
  });

  it('cannot be saved empty', () => {
    const emptied = after(
      editing,
      { type: 'typed', index: 0, body: '' },
      { type: 'typed', index: 1, body: ' ' }
    );
    expect(instructionsOf(emptied.editing ?? [])).toBe('## Goal\n\n## Steps');
    const blank = after(
      { type: 'editStarted', instructions: 'x' },
      { type: 'typed', index: 0, body: '' }
    );
    expect(canSave(blank, 'x')).toBe(false);
  });

  it('sends the bot with the parts put back together, and asks for a new summary', () => {
    const state = after(editing, { type: 'typed', index: 0, body: 'Sort and answer.' });
    expect(requestBody(AGENT, state)).toMatchObject({
      name: 'Inbox helper',
      tools: ['outlook_list_messages'],
      instructions: '## Goal\n\nSort and answer.\n\n## Steps\n\n1. Read it.\n2. File it.',
      refreshDescription: true,
    });
  });

  it('goes back to reading once saved', () => {
    expect(
      after(
        editing,
        { type: 'typed', index: 0, body: 'New.' },
        { type: 'saveStarted' },
        { type: 'saved' }
      )
    ).toEqual(INITIAL);
  });

  it('keeps the boxes as typed when the save is refused, and says why', () => {
    const state = after(
      editing,
      { type: 'typed', index: 0, body: 'New.' },
      { type: 'saveStarted' },
      { type: 'saveFailed', message: 'The instructions are too long.' }
    );
    expect(state.editing?.[0]?.body).toBe('New.');
    expect(errorLine(state)).toBe('The instructions are too long. Nothing was changed.');
  });

  it('drops what was typed on Cancel', () => {
    expect(
      after(editing, { type: 'typed', index: 0, body: 'New.' }, { type: 'cancelled' })
    ).toEqual(INITIAL);
  });

  it('holds still while a save is on its way', () => {
    const saving = after(
      editing,
      { type: 'typed', index: 0, body: 'New.' },
      { type: 'saveStarted' }
    );
    expect(reducer(saving, { type: 'cancelled' })).toBe(saving);
    expect(reducer(saving, { type: 'typed', index: 0, body: 'x' })).toBe(saving);
    expect(canSave(saving, STORED)).toBe(false);
  });
});
