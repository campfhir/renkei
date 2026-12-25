import type {
  BackgroundAgentView,
  BackgroundWatchView,
  ChatBackgroundView,
} from '@/lib/chat/background-view';
import {
  agentLine,
  agentStopLabel,
  agentTitle,
  backgroundReducer,
  canAct,
  countdown,
  hasActivity,
  initBackground,
  panelAgents,
  pillView,
  shouldPoll,
  stopping,
  unseenFailed,
  unwatching,
  waking,
  watchLine,
  watchTitle,
  type BackgroundAction,
  type BackgroundState,
} from './background-activity.model';

const NOW = new Date('2026-12-02T14:30:18.000Z').getTime();
const WAKES = '2026-12-02T14:34:00.000Z';

function agent(call: string, patch: Partial<BackgroundAgentView> = {}): BackgroundAgentView {
  return {
    toolUseId: call,
    taskId: `task-${call}`,
    taskNumber: 2,
    title: 'Find every caller of parseConfig',
    status: 'running',
    readOnly: true,
    script: false,
    scriptLine: null,
    steps: 9,
    maxSteps: 40,
    toolCalls: 14,
    lastTool: 'code_read_file',
    error: null,
    startedAt: '2026-12-02T14:20:00.000Z',
    finishedAt: null,
    ...patch,
  };
}

const view = (patch: Partial<ChatBackgroundView> = {}): ChatBackgroundView => ({
  agents: [],
  sleep: null,
  watches: [],
  ...patch,
});

function watch(id: string, patch: Partial<BackgroundWatchView> = {}): BackgroundWatchView {
  return {
    id,
    prNumber: 42,
    repoFullName: 'acme/site',
    branch: 'fix/login',
    pipelines: true,
    reviews: false,
    mergeWhenGreen: false,
    mergedInto: null,
    // Six days and a bit from NOW.
    expiresAt: '2026-12-08T20:00:00.000Z',
    ...patch,
  };
}

function run(actions: BackgroundAction[], from: BackgroundState = initBackground()) {
  return actions.reduce(backgroundReducer, from);
}

const loaded = (patch: Partial<ChatBackgroundView> = {}): BackgroundAction => ({
  type: 'loaded',
  view: view(patch),
});

describe('the background activity indicator', () => {
  it('a helper bot that finished or was stopped is told of, for its card, and shows nothing here', () => {
    const state = initBackground(
      view({ agents: [agent('a', { status: 'completed' }), agent('b', { status: 'interrupted' })] })
    );
    expect(pillView(state, NOW)).toBeNull();
    expect(panelAgents(state)).toEqual([]);
    expect(shouldPoll(state)).toBe(false);
  });

  it('is not drawn when nothing is going on behind the chat', () => {
    const state = run([loaded()]);
    expect(hasActivity(state)).toBe(false);
    expect(pillView(state, NOW)).toBeNull();
    // Nothing to open, so a press opens nothing.
    expect(run([{ type: 'toggled' }], state).open).toBe(false);
  });

  it('counts the helper bots working in the background', () => {
    const state = run([loaded({ agents: [agent('a'), agent('b'), agent('c')] })]);
    expect(pillView(state, NOW)).toMatchObject({ agents: 3, failed: 0, sleepLeft: null });
    expect(pillView(state, NOW)?.label).toBe('3 background helper bots working. Show details');
    const one = run([loaded({ agents: [agent('a')] })]);
    expect(pillView(one, NOW)?.label).toBe('1 background helper bot working. Show details');
  });
  it('says a script is working through steps, and counts its calls where a bot counts model steps', () => {
    const state = run([
      loaded({
        agents: [agent('a', { script: true, toolCalls: 120, lastTool: null }), agent('b')],
      }),
    ]);
    // Counted apart, each under its own mark.
    expect(pillView(state, NOW)).toMatchObject({ agents: 2, bots: 1, scripts: 1 });
    expect(pillView(state, NOW)?.label).toBe(
      '1 background helper bot working, working through steps in the background. Show details'
    );
    expect(agentLine(agent('a', { script: true, toolCalls: 120, lastTool: null }))).toBe(
      'Starting · 120 tool calls'
    );
    // The step it is on, when it named its steps.
    expect(
      agentLine(
        agent('a', {
          script: true,
          scriptLine: 'Reading each ticket · 1 of 2 steps done',
          toolCalls: 35,
          lastTool: 'jira_get_issue',
        })
      )
    ).toBe('Reading each ticket · 1 of 2 steps done · 35 tool calls');
    expect(agentStopLabel(agent('a', { script: true }))).toBe(
      'Stop the steps on #2 Find every caller of parseConfig'
    );
    expect(agentStopLabel(agent('b'))).toBe(
      'Stop the helper bot on #2 Find every caller of parseConfig'
    );
  });

  it('counts a sleep down to the second, and by the hour when it is long', () => {
    const state = run([loaded({ sleep: { deadlineAt: WAKES, reason: 'the staging pipeline' } })]);
    expect(pillView(state, NOW)).toMatchObject({ agents: 0, sleepLeft: '3:42' });
    expect(pillView(state, NOW + 1000)?.sleepLeft).toBe('3:41');
    expect(pillView(state, NOW)?.label).toBe('asleep, 3:42 left. Show details');
    expect(countdown(WAKES, new Date(WAKES).getTime() + 5000)).toBe('0:00');
    expect(countdown('2026-12-02T16:35:18.000Z', NOW)).toBe('2h 05m');
    expect(countdown('2026-12-02T14:30:27.000Z', NOW)).toBe('0:09');
  });

  it('carries the way back to the latest message while the reader has scrolled up', () => {
    const state = run([loaded({ sleep: { deadlineAt: WAKES, reason: null } })]);
    expect(pillView(state, NOW)?.jump).toBe('none');
    expect(pillView(state, NOW, 'latest')?.jump).toBe('latest');
    // The agent wrote while they were away: the press goes to that message.
    expect(pillView(state, NOW, 'message')?.jump).toBe('message');
    // With nothing behind the chat there is no pill to carry it: the thread shows its own.
    expect(pillView(run([loaded()]), NOW, 'latest')).toBeNull();
  });

  it('shows helper bots and a sleep together', () => {
    const state = run([
      loaded({ agents: [agent('a'), agent('b')], sleep: { deadlineAt: WAKES, reason: null } }),
    ]);
    expect(pillView(state, NOW)).toMatchObject({ agents: 2, sleepLeft: '3:42' });
    expect(pillView(state, NOW)?.label).toBe(
      '2 background helper bots working, asleep, 3:42 left. Show details'
    );
  });

  it('a press opens the details and another closes them; closing when shut does nothing', () => {
    const shut = run([loaded({ agents: [agent('a')] })]);
    const open = run([{ type: 'toggled' }], shut);
    expect(open.open).toBe(true);
    expect(pillView(open, NOW)?.label).toContain('Hide details');
    expect(run([{ type: 'toggled' }], open).open).toBe(false);
    expect(run([{ type: 'closed' }], open).open).toBe(false);
    expect(run([{ type: 'closed' }], shut)).toBe(shut);
  });

  it('a row says which task a helper bot is on, how far it is and what it last reached for', () => {
    expect(agentTitle(agent('a'))).toBe('#2 Find every caller of parseConfig');
    expect(agentTitle(agent('a', { taskNumber: null, title: 'Look into the logs' }))).toBe(
      'Look into the logs'
    );
    // What it is doing first, in the words its card in the thread uses, then how far it is.
    expect(agentLine(agent('a'))).toBe('Reading a file · step 9 of 40');
    expect(agentLine(agent('a', { lastTool: 'code_run' }))).toBe(
      'Running a command · step 9 of 40'
    );
    expect(agentLine(agent('a', { steps: 0, lastTool: null }))).toBe('Starting · step 0 of 40');
    // A tool with no words of its own is named.
    expect(agentLine(agent('a', { lastTool: 'jira_search' }))).toBe('Search · step 9 of 40');
  });

  it('a failed helper bot stays on the pill until the details have been opened', () => {
    const failed = agent('f', { status: 'failed', error: 'model unavailable' });
    const state = run([loaded({ agents: [agent('a'), failed] })]);
    expect(pillView(state, NOW)).toMatchObject({ agents: 1, failed: 1 });
    expect(pillView(state, NOW)?.label).toBe(
      '1 background helper bot working, 1 failed. Show details'
    );
    expect(agentLine(failed)).toBe('Failed: model unavailable');
    expect(agentLine({ ...failed, error: null })).toBe('Failed');

    // Opened: it is listed, and no longer counted.
    const open = run([{ type: 'toggled' }], state);
    expect(panelAgents(open).map((a) => a.toolUseId)).toEqual(['a', 'f']);
    expect(unseenFailed(open)).toEqual([]);
    expect(pillView(open, NOW)?.failed).toBe(0);
    // It stays listed through a refresh while the details are open…
    const refreshed = run([loaded({ agents: [agent('a'), failed] })], open);
    expect(panelAgents(refreshed).map((a) => a.toolUseId)).toEqual(['a', 'f']);
    // …and is gone once they are shut.
    const shut = run([{ type: 'closed' }], refreshed);
    expect(panelAgents(shut).map((a) => a.toolUseId)).toEqual(['a']);
    expect(pillView(shut, NOW)).toMatchObject({ agents: 1, failed: 0 });
  });

  it('a failure alone still draws the pill, and one already seen in this browser does not', () => {
    const failed = agent('f', { status: 'failed' });
    const fresh = run([loaded({ agents: [failed] })]);
    expect(pillView(fresh, NOW)).toMatchObject({ agents: 0, failed: 1 });
    const seen = run([{ type: 'seenRestored', seen: ['f'] }, loaded({ agents: [failed] })]);
    expect(pillView(seen, NOW)).toBeNull();
    expect(hasActivity(seen)).toBe(false);
  });

  it('the details close on their own when the last thing they showed has ended', () => {
    const open = run([loaded({ agents: [agent('a')] }), { type: 'toggled' }]);
    const ended = run([loaded()], open);
    expect(ended.open).toBe(false);
    expect(pillView(ended, NOW)).toBeNull();
  });

  it('Stop takes the helper bot off the list once the server has answered; one press at a time', () => {
    const open = run([loaded({ agents: [agent('a'), agent('b')] }), { type: 'toggled' }]);
    const pressed = run([{ type: 'stopPressed', toolUseId: 'a' }], open);
    expect(stopping(pressed, 'a')).toBe(true);
    expect(stopping(pressed, 'b')).toBe(false);
    expect(canAct(pressed)).toBe(false);
    // A second press while the first is out is ignored.
    expect(run([{ type: 'stopPressed', toolUseId: 'b' }], pressed)).toBe(pressed);
    const stopped = run([{ type: 'stopped', toolUseId: 'a' }], pressed);
    expect(panelAgents(stopped).map((a) => a.toolUseId)).toEqual(['b']);
    expect(canAct(stopped)).toBe(true);
    expect(stopped.open).toBe(true);
  });

  it('a refused stop keeps the helper bot listed and says why', () => {
    const pressed = run([
      loaded({ agents: [agent('a')] }),
      { type: 'toggled' },
      { type: 'stopPressed', toolUseId: 'a' },
    ]);
    const refused = run([{ type: 'actionFailed', message: 'Could not reach the server' }], pressed);
    expect(panelAgents(refused)).toHaveLength(1);
    expect(refused.error).toBe('Could not reach the server');
    expect(canAct(refused)).toBe(true);
    expect(run([{ type: 'errorDismissed' }], refused).error).toBeNull();
  });

  it('Wake now ends the sleep; with nothing else behind the chat the indicator goes', () => {
    const asleep = run([
      loaded({ sleep: { deadlineAt: WAKES, reason: 'the staging pipeline' } }),
      { type: 'toggled' },
    ]);
    const pressed = run([{ type: 'wakePressed' }], asleep);
    expect(waking(pressed)).toBe(true);
    expect(canAct(pressed)).toBe(false);
    const woken = run([{ type: 'woken' }], pressed);
    expect(woken.sleep).toBeNull();
    expect(woken.open).toBe(false);
    expect(pillView(woken, NOW)).toBeNull();
    // Not asleep: the press does nothing.
    const awake = run([loaded({ agents: [agent('a')] })]);
    expect(run([{ type: 'wakePressed' }], awake)).toBe(awake);
  });

  it('a refused wake leaves the chat asleep and says why', () => {
    const pressed = run([
      loaded({ sleep: { deadlineAt: WAKES, reason: null } }),
      { type: 'toggled' },
      { type: 'wakePressed' },
    ]);
    const refused = run([{ type: 'actionFailed', message: 'The assistant is replying.' }], pressed);
    expect(refused.sleep).not.toBeNull();
    expect(refused.error).toBe('The assistant is replying.');
    expect(waking(refused)).toBe(false);
  });

  it('opens on what the server found behind the chat, with no request of its own', () => {
    const state = initBackground(
      view({ agents: [agent('a')], sleep: { deadlineAt: WAKES, reason: null } })
    );
    expect(pillView(state, NOW)).toMatchObject({ agents: 1, sleepLeft: '3:42' });
    expect(pillView(initBackground(null), NOW)).toBeNull();
    expect(pillView(initBackground(), NOW)).toBeNull();
  });

  it('keeps asking only while a helper bot works or the chat sleeps; a quiet chat asks nothing', () => {
    expect(shouldPoll(run([loaded()]))).toBe(false);
    expect(shouldPoll(run([loaded({ agents: [agent('a')] })]))).toBe(true);
    expect(shouldPoll(run([loaded({ sleep: { deadlineAt: WAKES, reason: null } })]))).toBe(true);
    expect(shouldPoll(run([loaded({ agents: [agent('f', { status: 'failed' })] })]))).toBe(false);
  });
});

describe('watching a pull request', () => {
  it('shows on the pill by itself, and says so to a screen reader', () => {
    const state = run([loaded({ watches: [watch('w1'), watch('w2', { prNumber: 43 })] })]);
    expect(hasActivity(state)).toBe(true);
    expect(pillView(state, NOW)).toMatchObject({ watches: 2, agents: 0, sleepLeft: null });
    expect(pillView(state, NOW)?.label).toBe('watching 2 pull requests. Show details');
  });

  it('opens a row naming the pull request, what is watched and its branch', () => {
    const state = run([loaded({ watches: [watch('w1')] }), { type: 'toggled' }]);
    expect(state.open).toBe(true);
    expect(watchTitle(state.watches[0]!)).toBe('PR #42');
    expect(watchLine(state.watches[0]!, NOW)).toBe('pipeline · fix/login');
  });

  it('names no branch for a watch that never kept one', () => {
    expect(watchLine(watch('w1', { branch: null }), NOW)).toBe('pipeline');
  });

  it('a watch that went on past the merge names the branch whose pipeline it waits for', () => {
    expect(
      watchLine(watch('w1', { reviews: true, mergeWhenGreen: true, mergedInto: 'sandbox' }), NOW)
    ).toBe('merged · pipeline on sandbox');
  });

  it('says when a watch on reviews ends, and a merge when green', () => {
    const line = watchLine(
      watch('w1', { reviews: true, mergeWhenGreen: true, expiresAt: '2026-12-03T02:00:00.000Z' }),
      NOW
    );
    expect(line).toBe('pipeline and reviews, merges when green · fix/login · ends in under a day');
  });

  it('does not keep asking the server: a watch can last days', () => {
    expect(shouldPoll(run([loaded({ watches: [watch('w1')] })]))).toBe(false);
  });

  it('Stop watching takes the row away, and the pill with the last one', () => {
    const pressed = run([
      loaded({ watches: [watch('w1')] }),
      { type: 'toggled' },
      { type: 'unwatchPressed', id: 'w1' },
    ]);
    expect(unwatching(pressed, 'w1')).toBe(true);
    expect(canAct(pressed)).toBe(false);
    const stopped = run([{ type: 'unwatched', id: 'w1' }], pressed);
    expect(stopped.watches).toEqual([]);
    expect(stopped.open).toBe(false);
    expect(pillView(stopped, NOW)).toBeNull();
  });

  it('a refused stop keeps the watch and shows why', () => {
    const state = run([
      loaded({ watches: [watch('w1')] }),
      { type: 'toggled' },
      { type: 'unwatchPressed', id: 'w1' },
      { type: 'actionFailed', message: 'Could not reach the server' },
    ]);
    expect(state.watches).toHaveLength(1);
    expect(state.error).toBe('Could not reach the server');
    expect(canAct(state)).toBe(true);
  });

  it('a press for a watch that is not there does nothing', () => {
    const state = run([loaded({ watches: [watch('w1')] }), { type: 'unwatchPressed', id: 'gone' }]);
    expect(state.pending).toBeNull();
  });

  it('a watch that ended on the server leaves with the next answer', () => {
    const state = run([loaded({ watches: [watch('w1')] }), { type: 'toggled' }, loaded()]);
    expect(state.open).toBe(false);
    expect(pillView(state, NOW)).toBeNull();
  });
});
