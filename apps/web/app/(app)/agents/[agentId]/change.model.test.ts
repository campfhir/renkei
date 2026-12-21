import type { StoredAgent } from '@/lib/agents/store';
import {
  INITIAL,
  MAX_DRAFT_POLLS,
  canSave,
  canSubmit,
  draftRequestOf,
  errorLine,
  isBusy,
  progressLine,
  reducer,
  revisionLine,
  revisionOf,
  saveBodyOf,
  type ChangeAction,
  type ChangeState,
} from './change.model';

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

const ASK = 'Anything over $5,000 goes to Dana, and stop replying to newsletters.';
const STORED = '## Goal\n\nSort the mail.\n\n## Rules\n\nIgnore mail with no invoice.';

function after(...actions: ChangeAction[]): ChangeState {
  return actions.reduce(reducer, INITIAL);
}

const asked: ChangeAction[] = [{ type: 'opened' }, { type: 'typed', text: ASK }];
const written = {
  instructions:
    '## Goal\n\nSort the mail.\n\n## Rules\n\nIgnore mail with no invoice. Never reply to newsletters.',
  tools: ['outlook_send_mail'],
};
const reviewing: ChangeAction[] = [
  ...asked,
  { type: 'submitted' },
  { type: 'draftArrived', result: written },
];

describe('changing what a bot does', () => {
  it('opens on an empty box: the person says only what should be different', () => {
    const state = after({ type: 'opened' });
    expect(state.phase).toBe('asking');
    expect(state.text).toBe('');
  });

  it('cannot be sent until the change says something', () => {
    expect(canSubmit(after({ type: 'opened' }, { type: 'typed', text: 'Mail' }))).toBe(false);
    expect(
      after({ type: 'opened' }, { type: 'typed', text: 'Mail' }, { type: 'submitted' }).phase
    ).toBe('asking');
    expect(canSubmit(after(...asked))).toBe(true);
  });

  it('has the instructions revised when it is sent', () => {
    const state = after(...asked, { type: 'submitted' });
    expect(state.phase).toBe('drafting');
    expect(isBusy(state)).toBe(true);
    expect(progressLine(state)).toBe('Working out what that changes…');
  });

  it('asks for them to be revised, not written from nothing', () => {
    const request = draftRequestOf(AGENT, after(...asked, { type: 'submitted' }), [
      'An email arrives',
    ]);
    expect(request.text).toBe(
      [
        'A bot called "Inbox helper".',
        `The change its owner asks for: ${ASK}`,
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
      after(...asked, { type: 'submitted' }),
      []
    );
    expect(String(request.text)).toContain('It watches nothing');
    expect(request.triggerVars).toEqual([]);
  });

  it('shows the revision and saves nothing by itself', () => {
    const state = after(...reviewing);
    expect(state.phase).toBe('reviewing');
    expect(state.done).toBe(false);
    expect(isBusy(state)).toBe(false);
  });

  it('lists only the parts that differ, with what was put in', () => {
    const revision = revisionOf(after(...reviewing), STORED);
    expect(revision?.changed.map((part) => part.heading)).toEqual(['Rules']);
    expect(revision?.changed[0]?.pieces).toEqual([
      { kind: 'same', text: 'Ignore mail with no invoice.' },
      { kind: 'added', text: ' Never reply to newsletters.' },
    ]);
    expect(revision && revisionLine(revision)).toBe(
      '1 of 2 parts changes. The summary under its name is written again when you save.'
    );
  });

  it('shows a part the revision adds as all new, and one it drops as all taken out', () => {
    const state = after(
      ...asked,
      { type: 'submitted' },
      {
        type: 'draftArrived',
        result: {
          instructions: '## Goal\n\nSort the mail.\n\n## Done when\n\nThe inbox is empty.',
        },
      }
    );
    expect(revisionOf(state, STORED)?.changed).toEqual([
      { heading: 'Done when', pieces: [{ kind: 'added', text: 'The inbox is empty.' }] },
      { heading: 'Rules', pieces: [{ kind: 'removed', text: 'Ignore mail with no invoice.' }] },
    ]);
  });

  it('has nothing to save when the revision says what the bot already has', () => {
    const state = after(
      ...asked,
      { type: 'submitted' },
      {
        type: 'draftArrived',
        result: { instructions: STORED },
      }
    );
    expect(canSave(state, STORED)).toBe(false);
    const revision = revisionOf(state, STORED);
    expect(revision && revisionLine(revision)).toBe(
      'Its instructions already say that: nothing would change.'
    );
  });

  it('saves the revised instructions and leaves its tools, limits and watches alone', () => {
    const state = after(...reviewing, { type: 'saveStarted' });
    expect(state.phase).toBe('saving');
    const body = saveBodyOf(AGENT, state);
    expect(body).toMatchObject({
      name: 'Inbox helper',
      instructions: written.instructions,
      tools: ['outlook_list_messages'],
      guardrails: 'Never delete mail.',
      teammates: ['prep'],
      refreshDescription: true,
    });
    expect(body?.triggers).toEqual([
      { id: 't-mail', draft: { kind: 'event', eventId: 'microsoft/mail.received' }, enabled: true },
    ]);
  });

  it('has nothing to save before the instructions are revised', () => {
    expect(saveBodyOf(AGENT, after(...asked, { type: 'submitted' }))).toBeNull();
    expect(canSave(after(...asked, { type: 'submitted' }), STORED)).toBe(false);
  });

  it('closes once saved, and says it was done', () => {
    const state = after(...reviewing, { type: 'saveStarted' }, { type: 'saved' });
    expect(state.phase).toBe('closed');
    expect(state.done).toBe(true);
  });

  it('leaves the bot as it is when the revision is discarded', () => {
    expect(after(...reviewing, { type: 'closed' })).toEqual(INITIAL);
  });

  it('goes back to the box with what was asked when the person asks for something else', () => {
    const state = after(...reviewing, { type: 'askedAgain' });
    expect(state.phase).toBe('asking');
    expect(state.text).toBe(ASK);
    expect(state.instructions).toBeNull();
  });

  it('changes nothing when the revising fails, and keeps what was typed', () => {
    const state = after(...asked, { type: 'submitted' }, { type: 'draftFailed' });
    expect(state.phase).toBe('asking');
    expect(state.text).toBe(ASK);
    expect(errorLine(state)).toBe(
      'Its instructions could not be revised just now. Nothing was changed.'
    );
  });

  it('changes nothing when the draft comes back empty', () => {
    const state = after(
      ...asked,
      { type: 'submitted' },
      {
        type: 'draftArrived',
        result: { instructions: '  ' },
      }
    );
    expect(state.phase).toBe('asking');
    expect(saveBodyOf(AGENT, state)).toBeNull();
  });

  it('gives up after asking long enough', () => {
    let state = after(...asked, { type: 'submitted' });
    for (let ask = 0; ask < MAX_DRAFT_POLLS - 1; ask += 1) {
      state = reducer(state, { type: 'draftPending' });
    }
    expect(state.phase).toBe('drafting');
    state = reducer(state, { type: 'draftPending' });
    expect(state.phase).toBe('asking');
    expect(errorLine(state)).toMatch(/Nothing was changed\.$/);
  });

  it('says why when the drafting is refused outright', () => {
    const state = after(
      ...asked,
      { type: 'submitted' },
      {
        type: 'draftRefused',
        message: 'You have used your tokens for this week.',
      }
    );
    expect(errorLine(state)).toBe('You have used your tokens for this week. Nothing was changed.');
  });

  it('keeps the revision on screen when the save is refused', () => {
    const state = after(
      ...reviewing,
      { type: 'saveStarted' },
      {
        type: 'saveFailed',
        message: 'The instructions are too long.',
      }
    );
    expect(state.phase).toBe('reviewing');
    expect(state.instructions).toBe(written.instructions);
    expect(errorLine(state)).toBe('The instructions are too long. Nothing was changed.');
  });

  it('holds still while it works', () => {
    const drafting = after(...asked, { type: 'submitted' });
    expect(reducer(drafting, { type: 'closed' })).toBe(drafting);
    expect(reducer(drafting, { type: 'typed', text: 'x' })).toBe(drafting);
    const saving = after(...reviewing, { type: 'saveStarted' });
    expect(reducer(saving, { type: 'closed' })).toBe(saving);
    expect(reducer(saving, { type: 'askedAgain' })).toBe(saving);
  });
});
