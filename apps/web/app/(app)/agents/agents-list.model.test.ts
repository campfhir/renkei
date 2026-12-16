import {
  MESSAGE_OFF_REASON,
  canStartTask,
  cardStatus,
  init,
  isBusy,
  menuEntries,
  messageHref,
  reducer,
  startedFor,
  statusWord,
  watchesLine,
  type ListAction,
  type ListState,
} from './agents-list.model';

const fold = (actions: ListAction[], from: ListState = init()) => actions.reduce(reducer, from);

const nothing = { queued: 0, running: 0, waiting: 0 };

describe('the status word on a bot’s card', () => {
  it('a bot with nothing live is free', () => {
    expect(cardStatus(true, nothing)).toBe('free');
    expect(cardStatus(true, undefined)).toBe('free');
    expect(statusWord('free')).toBe('Free');
  });

  it('a bot with a task under way or up next is working', () => {
    expect(cardStatus(true, { ...nothing, running: 1 })).toBe('working');
    expect(cardStatus(true, { ...nothing, queued: 2 })).toBe('working');
    expect(statusWord('working')).toBe('Working');
  });

  it('a task waiting on a go-ahead comes before the work beside it', () => {
    expect(cardStatus(true, { queued: 1, running: 1, waiting: 1 })).toBe('waiting');
    expect(statusWord('waiting')).toBe('Waiting for you');
  });

  it('a bot that is off says Off, whatever it still has lying about', () => {
    expect(cardStatus(false, { queued: 1, running: 0, waiting: 1 })).toBe('off');
    expect(statusWord('off')).toBe('Off');
  });
});

describe('what a bot watches, in one line', () => {
  const watch = (summary: string, enabled = true) => ({ summary, enabled });

  it('names its watches', () => {
    expect(watchesLine([watch('New mail arrives'), watch('Every weekday at 8:00')])).toBe(
      'Watches: New mail arrives · Every weekday at 8:00'
    );
  });

  it('names the first two and counts the rest', () => {
    expect(watchesLine([watch('A'), watch('B'), watch('C'), watch('D')])).toBe(
      'Watches: A · B and 2 more'
    );
  });

  it('a bot with no watches only works when asked', () => {
    expect(watchesLine([])).toBe('Only works when asked');
  });

  it('a watch that is switched off is not watched', () => {
    expect(watchesLine([watch('New mail arrives', false)])).toBe('Only works when asked');
    expect(watchesLine([watch('A', false), watch('B')])).toBe('Watches: B');
  });
});

describe('Message', () => {
  it('opens a new chat with the bot', () => {
    expect(messageHref('abc')).toBe('/chat/new?agent=abc');
  });

  it('says why it is greyed on a bot that is off', () => {
    expect(MESSAGE_OFF_REASON).toBe('This bot is off. Turn it on to message it.');
  });
});

describe('a card’s menu', () => {
  const labels = (bot: Parameters<typeof menuEntries>[0]) =>
    menuEntries(bot).map((entry) => entry.label);

  it('offers everything on the viewer’s own bot', () => {
    expect(labels({ enabled: true, shared: false, watchKinds: ['schedule'] })).toEqual([
      'Check for work now',
      'Edit',
      'Turn off',
      'Delete',
    ]);
  });

  it('offers to turn a bot that is off back on', () => {
    expect(labels({ enabled: false, shared: false, watchKinds: [] })).toContain('Turn on');
  });

  it('does not offer to start a task on a bot that only reacts to events', () => {
    expect(canStartTask(['event', 'event'])).toBe(false);
    expect(labels({ enabled: true, shared: false, watchKinds: ['event'] })).toEqual([
      'Edit',
      'Turn off',
      'Delete',
    ]);
  });

  it('offers it when the bot watches nothing, or something besides events', () => {
    expect(canStartTask([])).toBe(true);
    expect(canStartTask(['event', 'schedule'])).toBe(true);
  });

  it('offers nothing but Message on a bot you can only ask', () => {
    expect(labels({ enabled: true, shared: true, askOnly: true, watchKinds: [] })).toEqual([]);
  });

  it('leaves Delete to the owner: a bot shared with you has none', () => {
    expect(labels({ enabled: true, shared: true, watchKinds: [] })).toEqual([
      'Check for work now',
      'Edit',
      'Turn off',
    ]);
  });
});

describe('pressing things on the cards', () => {
  it('one menu is open at a time, and pressing its button again closes it', () => {
    const open = fold([{ type: 'menuToggled', agentId: 'a' }]);
    expect(open.menuFor).toBe('a');
    expect(fold([{ type: 'menuToggled', agentId: 'b' }], open).menuFor).toBe('b');
    expect(fold([{ type: 'menuToggled', agentId: 'a' }], open).menuFor).toBeNull();
    expect(fold([{ type: 'menuClosed' }], open).menuFor).toBeNull();
  });

  it('starting a task closes the menu and holds that bot’s buttons until the answer', () => {
    const sent = fold([
      { type: 'menuToggled', agentId: 'a' },
      { type: 'startSent', agentId: 'a' },
    ]);
    expect(sent.menuFor).toBeNull();
    expect(isBusy(sent, 'a')).toBe(true);
    expect(isBusy(sent, 'b')).toBe(false);
  });

  it('a started task is linked from its bot’s card', () => {
    const state = fold([
      { type: 'startSent', agentId: 'a' },
      {
        type: 'startAnswered',
        agentId: 'a',
        name: 'Triage',
        answer: { kind: 'started', runId: 'r1' },
      },
    ]);
    expect(isBusy(state, 'a')).toBe(false);
    expect(startedFor(state, 'a')).toEqual({ href: '/agents/a/runs/r1' });
    expect(startedFor(state, 'b')).toBeNull();
  });

  it('a bot that already has a task going asks before lining up another', () => {
    const asked = fold([
      { type: 'startSent', agentId: 'a' },
      {
        type: 'startAnswered',
        agentId: 'a',
        name: 'Triage',
        answer: { kind: 'needs-confirm', message: 'Already working.' },
      },
    ]);
    expect(asked.confirmStart).toEqual({
      agentId: 'a',
      name: 'Triage',
      message: 'Already working.',
    });
    expect(startedFor(asked, 'a')).toBeNull();
    expect(fold([{ type: 'confirmStartCancelled' }], asked).confirmStart).toBeNull();

    const confirmed = fold(
      [
        { type: 'startSent', agentId: 'a' },
        {
          type: 'startAnswered',
          agentId: 'a',
          name: 'Triage',
          answer: { kind: 'started', runId: null },
        },
      ],
      asked
    );
    expect(confirmed.confirmStart).toBeNull();
    // why: started, though the server did not say which task, so there is
    // nothing to link to.
    expect(startedFor(confirmed, 'a')).toEqual({ href: null });
  });

  it('a refused start shows why, and starting again clears it', () => {
    const refused = fold([
      { type: 'startSent', agentId: 'a' },
      {
        type: 'startAnswered',
        agentId: 'a',
        name: 'Triage',
        answer: { kind: 'error', message: 'No model.' },
      },
    ]);
    expect(refused).toMatchObject({ busy: null, error: 'No model.', started: null });
    expect(fold([{ type: 'startSent', agentId: 'a' }], refused).error).toBeNull();
  });

  it('turning a bot on or off holds its buttons, and a refusal shows why', () => {
    const sent = fold([
      { type: 'menuToggled', agentId: 'a' },
      { type: 'toggleSent', agentId: 'a' },
    ]);
    expect(sent).toMatchObject({ menuFor: null, busy: 'a' });
    expect(fold([{ type: 'toggleAnswered', error: null }], sent)).toMatchObject({
      busy: null,
      error: null,
    });
    expect(fold([{ type: 'toggleAnswered', error: 'Not yours.' }], sent).error).toBe('Not yours.');
  });

  it('Delete asks first, and backing out deletes nothing', () => {
    const asked = fold([
      { type: 'menuToggled', agentId: 'a' },
      { type: 'deleteAsked', agentId: 'a', name: 'Triage' },
    ]);
    expect(asked).toMatchObject({
      menuFor: null,
      busy: null,
      deleting: { agentId: 'a', name: 'Triage' },
    });
    expect(fold([{ type: 'deleteCancelled' }], asked)).toMatchObject({
      deleting: null,
      busy: null,
    });
  });

  it('a confirmed delete keeps the question up until the answer, then closes it', () => {
    const sent = fold([
      { type: 'deleteAsked', agentId: 'a', name: 'Triage' },
      { type: 'deleteSent', agentId: 'a' },
    ]);
    expect(sent.deleting).not.toBeNull();
    expect(isBusy(sent, 'a')).toBe(true);
    expect(fold([{ type: 'deleteAnswered', error: null }], sent)).toMatchObject({
      deleting: null,
      busy: null,
      error: null,
    });
  });

  it('a refused delete closes the question and shows why', () => {
    const refused = fold([
      { type: 'deleteAsked', agentId: 'a', name: 'Triage' },
      { type: 'deleteSent', agentId: 'a' },
      { type: 'deleteAnswered', error: 'Not allowed.' },
    ]);
    expect(refused).toMatchObject({ deleting: null, busy: null, error: 'Not allowed.' });
  });
});
