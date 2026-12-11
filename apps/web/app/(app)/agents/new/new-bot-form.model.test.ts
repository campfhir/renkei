import { triggerEventById } from '@renkei/agents';
import {
  MAX_DRAFT_POLLS,
  botHref,
  canSubmit,
  draftRequestOf,
  draftTextOf,
  fallbackInstructions,
  initNewBot,
  isBusy,
  issuesAt,
  newBotReducer,
  otherIssues,
  progressLine,
  saveRequestOf,
  watchChoicesFor,
  watchNote,
  type NewBotAction,
  type NewBotState,
} from './new-bot-form.model';

const INBOX = 'microsoft/mail.received';
const ZOOM = 'zoom/meeting.summary_completed';
const WEBEX = 'webex/message.received';

const BOARD = { id: 'bot-board', name: 'Board watcher' };
const PREP = { id: 'bot-prep', name: 'Meeting prep' };

const JOB = 'Read new mail from customers, and draft a reply for me to check.';

function fresh(connectors: string[] = ['microsoft', 'zoom', 'webex']): NewBotState {
  return initNewBot({
    watchChoices: watchChoicesFor(connectors),
    teammateChoices: [BOARD, PREP],
  });
}

function after(state: NewBotState, ...actions: NewBotAction[]): NewBotState {
  return actions.reduce(newBotReducer, state);
}

/** A form with a name and a job, ready for the press. */
function filled(...more: NewBotAction[]): NewBotState {
  return after(
    fresh(),
    { type: 'nameChanged', value: 'Customer mail' },
    { type: 'jobChanged', value: JOB },
    ...more
  );
}

const DRAFTED = {
  name: 'Something the draft would have called it',
  instructions: '## Goal\n\nAnswer customers.\n\n## Done when\n\nA reply is drafted.',
  tools: ['outlook_get_message', 'outlook_reply_preview'],
  canAskQuestions: false,
};

describe('what the form offers to watch', () => {
  it('offers the inbox, Zoom meetings and Webex messages to someone connected to all three', () => {
    expect(fresh().watchChoices.map((choice) => choice.label)).toEqual([
      'My inbox',
      'My Zoom meetings',
      'Webex messages',
    ]);
  });

  it('offers only what the person has the connection for', () => {
    expect(watchChoicesFor(['zoom', 'jira']).map((choice) => choice.label)).toEqual([
      'My Zoom meetings',
    ]);
    expect(watchChoicesFor([])).toEqual([]);
  });

  it('offers only events the product really emits', () => {
    for (const choice of watchChoicesFor(['microsoft', 'zoom', 'webex'])) {
      expect(triggerEventById(choice.eventId)).toBeDefined();
    }
  });

  it('says under the chips what picking none, or some, means', () => {
    expect(watchNote(fresh())).toMatch(/^Leave this empty and it works only when you message it\./);
    expect(watchNote(after(fresh(), { type: 'watchToggled', eventId: INBOX }))).toMatch(
      /starts a task only when its job applies/
    );
  });
});

describe('filling the form in', () => {
  it('starts empty, with nothing watched and nobody to work with', () => {
    const state = fresh();
    expect(state).toMatchObject({ name: '', job: '', watches: [], teammates: [] });
    expect(isBusy(state)).toBe(false);
    expect(progressLine(state)).toBeNull();
  });

  it('keeps Add to my team off until the bot has both a name and a job', () => {
    expect(canSubmit(fresh())).toBe(false);
    expect(canSubmit(after(fresh(), { type: 'nameChanged', value: 'Customer mail' }))).toBe(false);
    expect(canSubmit(after(fresh(), { type: 'jobChanged', value: JOB }))).toBe(false);
    expect(
      canSubmit(
        after(fresh(), { type: 'nameChanged', value: '  ' }, { type: 'jobChanged', value: JOB })
      )
    ).toBe(false);
    expect(canSubmit(filled())).toBe(true);
  });

  it('picks any number of watches, and a second press takes one off again', () => {
    const two = filled(
      { type: 'watchToggled', eventId: WEBEX },
      { type: 'watchToggled', eventId: INBOX }
    );
    expect(two.watches).toEqual([WEBEX, INBOX]);
    expect(after(two, { type: 'watchToggled', eventId: WEBEX }).watches).toEqual([INBOX]);
  });

  it('ignores a watch or a teammate the form never offered', () => {
    const state = after(
      fresh(['microsoft']),
      { type: 'watchToggled', eventId: ZOOM },
      { type: 'teammateToggled', id: 'somebody-elses-bot' }
    );
    expect(state.watches).toEqual([]);
    expect(state.teammates).toEqual([]);
  });

  it('picks teammates the same way', () => {
    const state = filled(
      { type: 'teammateToggled', id: BOARD.id },
      { type: 'teammateToggled', id: PREP.id },
      { type: 'teammateToggled', id: BOARD.id }
    );
    expect(state.teammates).toEqual([PREP.id]);
  });
});

describe('Add to my team: the draft', () => {
  it('does nothing while the button is off', () => {
    const state = fresh();
    expect(after(state, { type: 'submitted' })).toBe(state);
  });

  it('first sends the name, the job and the watches in words to be drafted', () => {
    const state = filled(
      { type: 'watchToggled', eventId: ZOOM },
      { type: 'watchToggled', eventId: INBOX },
      { type: 'submitted' }
    );
    expect(state.phase).toBe('drafting');
    expect(progressLine(state)).toBe('Working out what it needs…');
    const body = draftRequestOf(state);
    expect(body.text).toBe(
      [
        'A bot called "Customer mail".',
        `Its job: ${JOB}`,
        'It watches my inbox, each time a new email arrives; and my Zoom meetings, each time the summary of one I hosted is ready. It is handed each one as it comes in and starts work only when its job applies.',
      ].join('\n\n')
    );
    expect(body.current).toBeNull();
    // The watches are the person's choice: the draft is not asked to suggest any.
    expect(body).not.toHaveProperty('suggestTriggers');
    // What a watch hands the bot is named, so the instructions can use it.
    expect(body.triggerVars).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'trigger.subject' }),
        expect.objectContaining({ name: 'trigger.meetingId' }),
      ])
    );
  });

  it('says so in the draft when the bot watches nothing', () => {
    const state = filled({ type: 'submitted' });
    expect(draftTextOf(state)).toMatch(/It watches nothing: it works when I, or a bot/);
    expect(draftRequestOf(state).triggerVars).toEqual([]);
  });

  it('holds the form still while the press is on its way', () => {
    const state = filled({ type: 'submitted' });
    expect(isBusy(state)).toBe(true);
    expect(canSubmit(state)).toBe(false);
    expect(
      after(
        state,
        { type: 'nameChanged', value: 'Another name' },
        { type: 'jobChanged', value: 'Another job entirely.' },
        { type: 'watchToggled', eventId: INBOX },
        { type: 'teammateToggled', id: BOARD.id },
        { type: 'submitted' }
      )
    ).toBe(state);
  });

  it('keeps waiting while the draft is being written, and says so when it is slow', () => {
    let state = filled({ type: 'submitted' }, { type: 'draftQueued', draftId: 'draft-1' });
    expect(state.draftId).toBe('draft-1');
    for (let polls = 0; polls < 10; polls += 1) state = after(state, { type: 'draftPending' });
    expect(state.phase).toBe('drafting');
    expect(progressLine(state)).toBe('Still working out what it needs. This can take a minute…');
    expect(saveRequestOf(state)).toBeNull();
  });
});

describe('Add to my team: the save', () => {
  it('saves the drafted instructions and tools under the name the person gave, on, asking before every change', () => {
    const state = filled(
      { type: 'watchToggled', eventId: INBOX },
      { type: 'teammateToggled', id: BOARD.id },
      { type: 'submitted' },
      { type: 'draftQueued', draftId: 'draft-1' },
      { type: 'draftPending' },
      { type: 'draftArrived', result: DRAFTED }
    );
    expect(state.phase).toBe('saving');
    expect(state.draftId).toBeNull();
    expect(progressLine(state)).toBe('Adding it to your team…');
    expect(saveRequestOf(state)).toEqual({
      name: 'Customer mail',
      instructions: DRAFTED.instructions,
      tools: DRAFTED.tools,
      triggers: [{ draft: { kind: 'event', eventId: INBOX }, enabled: true }],
      enabled: true,
      llmModelId: null,
      guardrails: null,
      canAskQuestions: true,
      allowedActions: [],
      connectorInstances: [],
      teammates: [BOARD.id],
      refreshDescription: true,
    });
  });

  it('saves a bot that watches nothing with no watches at all', () => {
    const state = filled({ type: 'submitted' }, { type: 'draftArrived', result: DRAFTED });
    expect(saveRequestOf(state)).toMatchObject({ triggers: [], teammates: [] });
  });

  it('sends the watches in the order the chips are shown, whatever order they were picked in', () => {
    const state = filled(
      { type: 'watchToggled', eventId: WEBEX },
      { type: 'watchToggled', eventId: INBOX },
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED }
    );
    expect(saveRequestOf(state)?.triggers).toEqual([
      { draft: { kind: 'event', eventId: INBOX }, enabled: true },
      { draft: { kind: 'event', eventId: WEBEX }, enabled: true },
    ]);
  });

  it('keeps the standing rules a draft took out of the job', () => {
    const state = filled(
      { type: 'submitted' },
      { type: 'draftArrived', result: { ...DRAFTED, guardrails: 'Only draft. Never send.' } }
    );
    expect(saveRequestOf(state)).toMatchObject({ guardrails: 'Only draft. Never send.' });
  });

  it('trims the name it saves', () => {
    const state = after(
      fresh(),
      { type: 'nameChanged', value: '  Customer mail ' },
      { type: 'jobChanged', value: JOB },
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED }
    );
    expect(saveRequestOf(state)).toMatchObject({ name: 'Customer mail' });
  });

  it('ends on the new bot’s page, the button still waiting until it takes over', () => {
    const state = filled(
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED },
      { type: 'saved', agentId: 'bot-new' }
    );
    expect(state).toMatchObject({ phase: 'done', agentId: 'bot-new' });
    expect(isBusy(state)).toBe(true);
    expect(botHref('bot-new')).toBe('/agents/bot-new');
  });
});

describe('when no draft comes, the bot is saved with the job as written', () => {
  const fallback = {
    name: 'Customer mail',
    instructions: `## Goal\n\n${JOB}`,
    tools: [],
    guardrails: null,
    enabled: true,
    canAskQuestions: true,
    allowedActions: [],
  };

  it('puts the job under a Goal heading', () => {
    expect(fallbackInstructions(`  ${JOB}\n`)).toBe(`## Goal\n\n${JOB}`);
  });

  it.each<[string, NewBotAction[]]>([
    ['drafting could not be started', [{ type: 'draftStartFailed' }]],
    [
      'the draft failed',
      [
        { type: 'draftQueued', draftId: 'draft-1' },
        { type: 'draftPending' },
        { type: 'draftFailed' },
      ],
    ],
    [
      'the draft came back with no instructions',
      [{ type: 'draftArrived', result: { instructions: '   ', tools: ['outlook_get_message'] } }],
    ],
    ['the draft came back empty', [{ type: 'draftArrived', result: null }]],
  ])('when %s', (_why, answers) => {
    const state = filled(
      { type: 'watchToggled', eventId: INBOX },
      { type: 'submitted' },
      ...answers
    );
    expect(state.phase).toBe('saving');
    expect(saveRequestOf(state)).toMatchObject({
      ...fallback,
      // The watches and the rest of the form are kept all the same.
      triggers: [{ draft: { kind: 'event', eventId: INBOX }, enabled: true }],
    });
  });

  it('stops waiting for a draft after a minute and a half', () => {
    let state = filled({ type: 'submitted' }, { type: 'draftQueued', draftId: 'draft-1' });
    for (let polls = 0; polls < MAX_DRAFT_POLLS - 1; polls += 1) {
      state = after(state, { type: 'draftPending' });
    }
    expect(state.phase).toBe('drafting');
    state = after(state, { type: 'draftPending' });
    expect(state.phase).toBe('saving');
    expect(state.draftId).toBeNull();
    expect(saveRequestOf(state)).toMatchObject(fallback);
  });

  it('pays no mind to a draft answer that arrives once the save is under way', () => {
    const saving = filled({ type: 'submitted' }, { type: 'draftFailed' });
    expect(after(saving, { type: 'draftArrived', result: DRAFTED }, { type: 'draftPending' })).toBe(
      saving
    );
  });
});

describe('a refused or failed save keeps the form', () => {
  const taken = [{ path: 'name', message: 'You already have a bot with this name.' }];

  function refused(): NewBotState {
    return filled(
      { type: 'watchToggled', eventId: INBOX },
      { type: 'teammateToggled', id: PREP.id },
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED },
      { type: 'saveRefused', issues: taken }
    );
  }

  it('shows a taken name under the name and leaves everything typed where it was', () => {
    const state = refused();
    expect(state).toMatchObject({
      phase: 'editing',
      name: 'Customer mail',
      job: JOB,
      watches: [INBOX],
      teammates: [PREP.id],
    });
    expect(issuesAt(state, 'name')).toEqual(['You already have a bot with this name.']);
    expect(otherIssues(state)).toEqual([]);
    expect(canSubmit(state)).toBe(true);
  });

  it('takes the name’s refusal away once the name is changed', () => {
    const state = after(refused(), { type: 'nameChanged', value: 'Customer mail 2' });
    expect(issuesAt(state, 'name')).toEqual([]);
  });

  it('saves the same draft under the new name without drafting again', () => {
    const state = after(
      refused(),
      { type: 'nameChanged', value: 'Customer mail 2' },
      { type: 'submitted' }
    );
    // The draft was made for this job and these watches: nothing to work out again.
    expect(state.phase).toBe('saving');
    expect(saveRequestOf(state)).toMatchObject({
      name: 'Customer mail 2',
      instructions: DRAFTED.instructions,
      tools: DRAFTED.tools,
    });
  });

  it.each<[string, NewBotAction]>([
    ['the job', { type: 'jobChanged', value: 'Something else entirely, please.' }],
    ['the watches', { type: 'watchToggled', eventId: ZOOM }],
  ])('drafts again when %s changed since', (_what, change) => {
    const state = after(refused(), change, { type: 'submitted' });
    expect(state.phase).toBe('drafting');
    expect(state.plan).toBeNull();
  });

  it('tries for a real draft again after a save that fell back to the job as written', () => {
    const state = filled(
      { type: 'submitted' },
      { type: 'draftFailed' },
      { type: 'saveRefused', issues: taken },
      { type: 'submitted' }
    );
    expect(state.phase).toBe('drafting');
  });

  it('shows a refusal about a watch under the watches, and about a teammate under the teammates', () => {
    const state = filled(
      { type: 'watchToggled', eventId: INBOX },
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED },
      {
        type: 'saveRefused',
        issues: [
          { path: 'triggers.0', message: 'That event is not one a bot can watch.' },
          { path: 'teammates', message: 'A bot can only work with your own other bots.' },
        ],
      }
    );
    expect(issuesAt(state, 'triggers')).toEqual(['That event is not one a bot can watch.']);
    expect(issuesAt(state, 'teammates')).toEqual(['A bot can only work with your own other bots.']);
    expect(issuesAt(state, 'name')).toEqual([]);
    expect(issuesAt(after(state, { type: 'watchToggled', eventId: INBOX }), 'triggers')).toEqual(
      []
    );
  });

  it('shows a refusal of what was drafted beside the button, and drafts afresh on the next press', () => {
    const state = filled(
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED },
      {
        type: 'saveRefused',
        issues: [
          { path: 'tools.1', message: 'The tool "outlook_reply_preview" is not available.' },
        ],
      }
    );
    expect(otherIssues(state)).toEqual(['The tool "outlook_reply_preview" is not available.']);
    expect(state.job).toBe(JOB);
    expect(after(state, { type: 'submitted' }).phase).toBe('drafting');
  });

  it('says why when the save failed outright, and clears that on the next press', () => {
    const failed = filled(
      { type: 'submitted' },
      { type: 'draftArrived', result: DRAFTED },
      { type: 'saveFailed', error: 'Could not reach the server' }
    );
    expect(failed).toMatchObject({
      phase: 'editing',
      error: 'Could not reach the server',
      job: JOB,
    });
    expect(after(failed, { type: 'submitted' }).error).toBeNull();

    const silent = filled(
      { type: 'submitted' },
      { type: 'draftFailed' },
      { type: 'saveFailed', error: null }
    );
    expect(silent.error).toBe('The bot could not be added. Nothing was saved; try again.');
  });
});
