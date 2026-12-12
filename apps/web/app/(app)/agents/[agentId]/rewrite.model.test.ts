import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  MAX_DRAFT_POLLS,
  canSubmit,
  draftRequestOf,
  errorLine,
  isBusy,
  progressLine,
  reducer,
  saveBodyOf,
  type RewriteAction,
  type RewriteState,
} from './rewrite.model';

const AGENT: StoredAgent = {
  id: 'bot-1',
  name: 'Inbox helper',
  description: 'Sorts the mail.',
  descriptionStatus: 'ok',
  reviewNotes: null,
  instructions: '## Goal\n\nSort the mail.',
  tools: ['outlook_list_messages'],
  revision: 3,
  llmModelId: 'model-1',
  enabled: true,
  guardrails: 'Never delete mail.',
  canAskQuestions: true,
  allowedActions: [],
  connectorInstances: [],
  teammates: ['prep'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  triggers: [
    {
      id: 't-mail',
      draft: { kind: 'event', eventId: 'microsoft/mail.received' },
      enabled: true,
      lastFiredAt: null,
      lastError: null,
      nextRunAt: null,
      keyHint: null,
    },
  ],
};

const JOB = 'Read new mail from customers and draft a reply for me to check.';

function after(...actions: RewriteAction[]): RewriteState {
  return actions.reduce(reducer, INITIAL);
}

const typed: RewriteAction[] = [
  { type: 'editStarted', job: 'Sorts the mail.' },
  { type: 'typed', text: JOB },
];
const written = { instructions: '## Goal\n\nReply to customers.', tools: ['outlook_send_mail'] };

describe('changing a bot’s job', () => {
  it('opens on the job as it stands', () => {
    expect(after({ type: 'editStarted', job: 'Sorts the mail.' }).text).toBe('Sorts the mail.');
  });

  it('cannot be saved until the job says something', () => {
    expect(
      canSubmit(after({ type: 'editStarted', job: '' }, { type: 'typed', text: 'Mail' }))
    ).toBe(false);
    expect(canSubmit(after(...typed))).toBe(true);
  });

  it('has the instructions written again when it is saved', () => {
    const state = after(...typed, { type: 'submitted' });
    expect(state.phase).toBe('drafting');
    expect(isBusy(state)).toBe(true);
    expect(progressLine(state)).toBe('Writing its instructions again for this job…');
  });

  it('asks for them to be revised, not written from nothing', () => {
    const request = draftRequestOf(AGENT, after(...typed, { type: 'submitted' }), [
      'An email arrives',
    ]);
    expect(request.text).toBe(
      [
        'A bot called "Inbox helper".',
        `Its job: ${JOB}`,
        'It starts by itself on: An email arrives. It is handed each one as it comes in and starts work only when its job applies.',
      ].join('\n\n')
    );
    expect(request.current).toEqual({
      instructions: '## Goal\n\nSort the mail.',
      tools: ['outlook_list_messages'],
    });
    expect(request.guardrails).toBe('Never delete mail.');
    expect(request.agentId).toBe('bot-1');
    expect(Array.isArray(request.triggerVars) && request.triggerVars.length > 0).toBe(true);
  });

  it('says a bot that watches nothing works when asked', () => {
    const request = draftRequestOf(
      { ...AGENT, triggers: [] },
      after(...typed, { type: 'submitted' }),
      []
    );
    expect(String(request.text)).toContain('It watches nothing');
    expect(request.triggerVars).toEqual([]);
  });

  it('saves the new instructions and leaves its tools, limits and watches alone', () => {
    const state = after(...typed, { type: 'submitted' }, { type: 'draftArrived', result: written });
    expect(state.phase).toBe('saving');
    const body = saveBodyOf(AGENT, state);
    expect(body).toMatchObject({
      name: 'Inbox helper',
      instructions: '## Goal\n\nReply to customers.',
      tools: ['outlook_list_messages'],
      guardrails: 'Never delete mail.',
      teammates: ['prep'],
      refreshDescription: true,
    });
    expect(body?.triggers).toEqual([
      { id: 't-mail', draft: { kind: 'event', eventId: 'microsoft/mail.received' }, enabled: true },
    ]);
  });

  it('has nothing to save before the instructions are written', () => {
    expect(saveBodyOf(AGENT, after(...typed, { type: 'submitted' }))).toBeNull();
  });

  it('goes back to reading once saved, and says it was done', () => {
    const state = after(
      ...typed,
      { type: 'submitted' },
      { type: 'draftArrived', result: written },
      { type: 'saved' }
    );
    expect(state.phase).toBe('reading');
    expect(state.done).toBe(true);
  });

  it('changes nothing when the writing fails, and keeps what was typed', () => {
    const state = after(...typed, { type: 'submitted' }, { type: 'draftFailed' });
    expect(state.phase).toBe('editing');
    expect(state.text).toBe(JOB);
    expect(errorLine(state)).toBe(
      'Its instructions could not be written again just now. Nothing was changed.'
    );
  });

  it('changes nothing when the draft comes back empty', () => {
    const state = after(
      ...typed,
      { type: 'submitted' },
      {
        type: 'draftArrived',
        result: { instructions: '  ' },
      }
    );
    expect(state.phase).toBe('editing');
    expect(saveBodyOf(AGENT, state)).toBeNull();
  });

  it('gives up after asking long enough', () => {
    let state = after(...typed, { type: 'submitted' });
    for (let ask = 0; ask < MAX_DRAFT_POLLS - 1; ask += 1) {
      state = reducer(state, { type: 'draftPending' });
    }
    expect(state.phase).toBe('drafting');
    state = reducer(state, { type: 'draftPending' });
    expect(state.phase).toBe('editing');
    expect(errorLine(state)).toMatch(/Nothing was changed\.$/);
  });

  it('says why when the drafting is refused outright', () => {
    const state = after(
      ...typed,
      { type: 'submitted' },
      {
        type: 'draftRefused',
        message: 'You have used your tokens for this week.',
      }
    );
    expect(errorLine(state)).toBe('You have used your tokens for this week. Nothing was changed.');
  });

  it('keeps what was typed when the save is refused', () => {
    const state = after(
      ...typed,
      { type: 'submitted' },
      { type: 'draftArrived', result: written },
      { type: 'saveFailed', message: 'The instructions are too long.' }
    );
    expect(state.phase).toBe('editing');
    expect(state.text).toBe(JOB);
    expect(errorLine(state)).toBe('The instructions are too long. Nothing was changed.');
  });

  it('holds still while it works', () => {
    const drafting = after(...typed, { type: 'submitted' });
    expect(reducer(drafting, { type: 'cancelled' })).toBe(drafting);
    expect(reducer(drafting, { type: 'typed', text: 'x' })).toBe(drafting);
    expect(reducer(drafting, { type: 'submitted' })).toBe(drafting);
  });
});

describe('writing the instructions again from the job as it stands', () => {
  it('starts from reading, with the job handed in', () => {
    const state = after({ type: 'submitted', job: 'Sorts the mail for me.' });
    expect(state.phase).toBe('drafting');
    expect(state.text).toBe('Sorts the mail for me.');
  });

  it('does nothing for a bot with no job to speak of', () => {
    expect(after({ type: 'submitted', job: '' })).toBe(INITIAL);
  });

  it('keeps the job it was handed when it fails, to change and try again', () => {
    const state = after(
      { type: 'submitted', job: 'Sorts the mail for me.' },
      { type: 'draftFailed' }
    );
    expect(state.phase).toBe('editing');
    expect(state.error).not.toBeNull();
  });
});
