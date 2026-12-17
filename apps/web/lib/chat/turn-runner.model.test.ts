/**
 * What a chat turn decides (turn-runner.model.ts), as someone reading the
 * thread would describe it. The runner's own suite (turn-runner.test.ts)
 * keeps what only the loop shows: that the calls are made, streamed,
 * stored and waited on.
 */

import type { LlmContentBlock } from '@renkei/agent-llm';
import type { ToolDecision, ToolKind } from './tool-decision';
import {
  MAX_SILENT_RETRIES,
  MODEL_CALL_TIMEOUT_MS,
  PERMISSION_BLOCKED_RESULT,
  RESUMED_TURN_MIN_BUDGET_MS,
  afterModelError,
  atItsTurn,
  beforeCall,
  endingAfterFailedCall,
  initialTurnState,
  modelCallTimeout,
  permissionBudgetMs,
  refusalBeforeRound,
  refusalOfAnswer,
  refusalText,
  turnReducer,
  type TurnAction,
  type TurnPermissions,
  type TurnRules,
  type TurnState,
} from './turn-runner.model';

const START = 1_000_000;
const WALL_CLOCK = 10 * 60_000;

const rules = (more: Partial<TurnRules> = {}): TurnRules => ({
  maxIterations: 25,
  permissionWaitMs: 60 * 60_000,
  readOnlyTools: new Set(['search']),
  permissions: null,
  autoContinue: null,
  ...more,
});

const fresh = (more: Partial<TurnRules> = {}) =>
  initialTurnState(rules(more), { nowMs: START, wallClockMs: WALL_CLOCK });

const run = (actions: TurnAction[], from: TurnState = fresh()) => actions.reduce(turnReducer, from);

const text = (value: string): LlmContentBlock => ({ type: 'text', text: value });
const thought: LlmContentBlock = { type: 'thinking', thinking: 'hmm', signature: 'sig' };
const call = (name: string): LlmContentBlock => ({
  type: 'tool_use',
  id: `tu_${name}`,
  name,
  input: {},
});
const replied = (...content: LlmContentBlock[]): TurnAction => ({ type: 'replied', content });

/** A policy where read tools run, act tools ask, and the named ones are refused. */
const policy = (more: Partial<TurnPermissions> & { refuse?: string[] } = {}): TurnPermissions => {
  const { refuse = [], ...rest } = more;
  return {
    decide: (name: string, kind: ToolKind): ToolDecision =>
      refuse.includes(name) ? 'refuse' : kind === 'read' ? 'run' : 'ask',
    ...rest,
  };
};

const AUTO = {
  doneTool: 'task_complete',
  nudge: 'Carry on.',
  maxContinues: 2,
  subagentTool: 'code_delegate',
};

describe('the clock and the call count', () => {
  it('gives a fresh turn its whole wall clock', () => {
    expect(fresh().deadline).toBe(START + WALL_CLOCK);
    expect(beforeCall(fresh(), START + WALL_CLOCK)).toEqual({ go: true });
  });

  it('stops a turn that ran out of time', () => {
    expect(beforeCall(fresh(), START + WALL_CLOCK + 1)).toEqual({
      go: false,
      status: 'interrupted',
      error: 'The reply exceeded its time budget and was stopped.',
    });
  });

  it('does not count time spent waiting on the person against the turn', () => {
    const waited = run([
      { type: 'permissionAnswered', name: 'jira_create', answer: 'once', waitedMs: 5 * 60_000 },
    ]);
    expect(waited.deadline).toBe(START + WALL_CLOCK + 5 * 60_000);
    expect(beforeCall(waited, START + WALL_CLOCK + 60_000)).toEqual({ go: true });
  });

  it('fails a turn that made as many calls as it may', () => {
    const capped = run(
      [{ type: 'callStarted' }, { type: 'callStarted' }],
      fresh({ maxIterations: 2 })
    );
    expect(capped.iterations).toBe(2);
    expect(beforeCall(capped, START)).toEqual({
      go: false,
      status: 'failed',
      error:
        'The reply reached the limit of 2 steps in one turn and was stopped. Send a message to carry on.',
    });
  });
});

describe('how long one model call may take', () => {
  it('gives a call its usual five minutes while the turn has more than that left', () => {
    expect(modelCallTimeout(fresh(), START)).toEqual({
      ms: MODEL_CALL_TIMEOUT_MS,
      budgetBound: false,
    });
  });

  it('cuts a call short to what is left of the turn, so the turn ends on time', () => {
    const late = START + WALL_CLOCK - 90_000;
    expect(modelCallTimeout(fresh(), late)).toEqual({ ms: 90_000, budgetBound: true });
  });

  it('ends a turn whose call ran out its time as out of time, not as a failure', () => {
    expect(endingAfterFailedCall('timeout', true)).toBe('interrupted');
    expect(endingAfterFailedCall('timeout', false)).toBe('failed');
    expect(endingAfterFailedCall('network', true)).toBe('failed');
  });
});

describe('a resumed turn', () => {
  const seed = {
    startedAt: START,
    iterations: 4,
    continues: 1,
    silentRetries: 1,
    spawnedSubagent: true,
    taskDone: false,
    inputTokens: 100,
    outputTokens: 50,
  };

  it('keeps its counters and its clock from when it began', () => {
    const state = initialTurnState(rules(), {
      nowMs: START + 60_000,
      wallClockMs: WALL_CLOCK,
      resume: seed,
    });
    expect(state.iterations).toBe(4);
    expect(state.continues).toBe(1);
    expect(state.silentRetries).toBe(1);
    expect(state.spawnedSubagent).toBe(true);
    expect(state.deadline).toBe(START + WALL_CLOCK);
  });

  it('still gets a little time to answer when its own was spent before the restart', () => {
    const late = START + WALL_CLOCK + 30_000;
    const state = initialTurnState(rules(), { nowMs: late, wallClockMs: WALL_CLOCK, resume: seed });
    expect(state.deadline).toBe(late + RESUMED_TURN_MIN_BUDGET_MS);
  });
});

describe('what a reply leads to', () => {
  it('finishes the turn on a reply that says something', () => {
    expect(run([replied(text('Done.'))]).next).toBe('complete');
  });

  it('runs the tool calls of a reply that makes some', () => {
    expect(run([replied(text('Looking.'), call('search'))]).next).toBe('tools');
  });

  it('asks again, twice, after a reply that only thought, then ends on it', () => {
    const once = run([replied(thought)]);
    expect(once.next).toBe('silent-retry');
    const twice = run([replied(thought)], once);
    expect(twice.next).toBe('silent-retry');
    expect(twice.silentRetries).toBe(MAX_SILENT_RETRIES);
    expect(run([replied(thought)], twice).next).toBe('complete');
  });

  it('takes blank text for nothing said', () => {
    expect(run([replied(thought, text('  \n'))]).next).toBe('silent-retry');
  });
});

describe('Auto mode', () => {
  const auto = () => fresh({ autoContinue: AUTO });

  it('never nudges a turn that handed nothing to a sub-agent', () => {
    expect(run([replied(text('Edited the file.'))], auto()).next).toBe('complete');
  });

  it('nudges a turn that handed work off and stopped, up to its limit', () => {
    const handedOff = run([replied(call('code_delegate'))], auto());
    expect(handedOff.spawnedSubagent).toBe(true);
    const first = run([replied(text('Waiting.'))], handedOff);
    expect(first.next).toBe('nudge');
    const second = run([replied(text('Still waiting.'))], first);
    expect(second.next).toBe('nudge');
    expect(second.continues).toBe(2);
    expect(run([replied(text('Giving up.'))], second).next).toBe('complete');
  });

  it('finishes once the model marked the task complete', () => {
    const done = run(
      [
        replied(call('code_delegate')),
        replied(call('task_complete')),
        { type: 'toolFinished', name: 'task_complete', isError: false },
      ],
      auto()
    );
    expect(done.taskDone).toBe(true);
    expect(run([replied(text('All done.'))], done).next).toBe('complete');
  });

  it('does not take a failed task_complete for the task being done', () => {
    const state = run(
      [
        replied(call('code_delegate')),
        { type: 'toolFinished', name: 'task_complete', isError: true },
        replied(text('Hmm.')),
      ],
      auto()
    );
    expect(state.taskDone).toBe(false);
    expect(state.next).toBe('nudge');
  });
});

describe('a model call that failed', () => {
  const failure = (more: Partial<Parameters<typeof afterModelError>[1]> = {}) => ({
    kind: 'network' as const,
    stopped: false,
    streamed: false,
    canRecoverContext: true,
    networkRetries: 0,
    ...more,
  });

  it('is never tried again after Stop or shutdown', () => {
    expect(afterModelError(fresh(), failure({ kind: 'aborted' }))).toBe('give-up');
    expect(afterModelError(fresh(), failure({ stopped: true }))).toBe('give-up');
  });

  it('is tried once more on a fresh connection when the wire dropped before anything showed', () => {
    expect(afterModelError(fresh(), failure())).toBe('retry');
    expect(afterModelError(fresh(), failure({ kind: 'provider_error' }))).toBe('retry');
    expect(afterModelError(fresh(), failure({ networkRetries: 1 }))).toBe('give-up');
  });

  it('is not tried again once the person has seen part of the reply', () => {
    expect(afterModelError(fresh(), failure({ streamed: true }))).toBe('give-up');
  });

  it('is not tried again when the provider actually said no', () => {
    expect(afterModelError(fresh(), failure({ kind: 'invalid_request' }))).toBe('give-up');
    expect(afterModelError(fresh(), failure({ kind: 'auth' }))).toBe('give-up');
  });

  it('folds the history and asks again when the prompt was too long, twice at most', () => {
    const tooLong = failure({ kind: 'context_length' });
    expect(afterModelError(fresh(), tooLong)).toBe('recover-context');
    const twice = run([{ type: 'contextRecoveryStarted' }, { type: 'contextRecoveryStarted' }]);
    expect(afterModelError(twice, tooLong)).toBe('give-up');
  });

  it('cannot fold when the turn has no way to, or the reply already started', () => {
    expect(
      afterModelError(fresh(), failure({ kind: 'context_length', canRecoverContext: false }))
    ).toBe('give-up');
    expect(afterModelError(fresh(), failure({ kind: 'context_length', streamed: true }))).toBe(
      'give-up'
    );
  });

  it('still gets its fresh-connection try after a fold', () => {
    const folded = run([{ type: 'contextRecoveryStarted' }]);
    expect(afterModelError(folded, failure())).toBe('retry');
  });
});

describe('which tool calls run', () => {
  it('runs everything when the turn has no permission policy', () => {
    expect(refusalBeforeRound(fresh(), 'jira_create', false)).toBeNull();
    expect(atItsTurn(fresh(), 'jira_create')).toBe('run');
  });

  it('runs a read and asks before an act', () => {
    const state = fresh({ permissions: policy() });
    expect(atItsTurn(state, 'search')).toBe('run');
    expect(atItsTurn(state, 'jira_create')).toBe('ask');
  });

  it('refuses before the round what the layers refuse or the person blocked', () => {
    const state = fresh({
      permissions: policy({ refuse: ['shell'], denied: new Set(['delete_repo']) }),
    });
    expect(refusalBeforeRound(state, 'shell', false)).toBe('blocked');
    expect(refusalBeforeRound(state, 'delete_repo', false)).toBe('blocked');
  });

  it('refuses a tool the chat goes without, or one only a preview card may act on', () => {
    const state = fresh({
      permissions: policy({
        unavailable: new Map([['memory_save', 'Not in a temporary chat.']]),
        previewOnly: new Map([['jira_create', 'jira_preview_issue']]),
      }),
    });
    expect(refusalBeforeRound(state, 'memory_save', false)).toBe('unavailable');
    expect(refusalBeforeRound(state, 'jira_create', false)).toBe('preview');
    expect(refusalText(state, 'unavailable', 'memory_save')).toBe('Not in a temporary chat.');
    expect(refusalText(state, 'preview', 'jira_create')).toMatch(/Call jira_preview_issue instead/);
  });

  it('refuses a call whose arguments were cut off, unless something refuses it first', () => {
    const state = fresh({ permissions: policy({ refuse: ['shell'] }) });
    expect(refusalBeforeRound(state, 'search', true)).toBe('truncated');
    expect(refusalBeforeRound(state, 'shell', true)).toBe('blocked');
  });

  it('runs a tool answered "always" without asking again this turn', () => {
    const state = run(
      [{ type: 'permissionAnswered', name: 'jira_create', answer: 'always', waitedMs: 0 }],
      fresh({ permissions: policy() })
    );
    expect(atItsTurn(state, 'jira_create')).toBe('run');
  });

  it('keeps asking about a locked tool, whatever was answered', () => {
    const state = run(
      [{ type: 'permissionAnswered', name: 'deploy', answer: 'always', waitedMs: 0 }],
      fresh({ permissions: policy({ locked: new Set(['deploy']) }) })
    );
    expect(atItsTurn(state, 'deploy')).toBe('ask');
  });

  it('asks again after a one-off yes or no', () => {
    const base = fresh({ permissions: policy() });
    for (const answer of ['once', 'deny'] as const) {
      const state = run(
        [{ type: 'permissionAnswered', name: 'jira_create', answer, waitedMs: 0 }],
        base
      );
      expect(atItsTurn(state, 'jira_create')).toBe('ask');
    }
  });

  it('blocks the rest of the round, and the turn, after "block in this chat"', () => {
    const state = run(
      [{ type: 'permissionAnswered', name: 'jira_create', answer: 'deny-chat', waitedMs: 0 }],
      fresh({ permissions: policy() })
    );
    expect(atItsTurn(state, 'jira_create')).toBe('blocked');
    expect(refusalBeforeRound(state, 'jira_create', false)).toBe('blocked');
    expect(refusalText(state, 'blocked', 'jira_create')).toBe(PERMISSION_BLOCKED_RESULT);
  });

  it('tells the model a refused or unanswered ask was not made, and lets an allowed one run', () => {
    expect(refusalOfAnswer('deny')).toBe('deny');
    expect(refusalOfAnswer('deny-always')).toBe('deny');
    expect(refusalOfAnswer('timeout')).toBe('timeout');
    expect(refusalOfAnswer('once')).toBeNull();
    expect(refusalOfAnswer('chat')).toBeNull();
  });

  it('shares one waiting budget across every ask in the turn', () => {
    const state = run(
      [
        { type: 'permissionAnswered', name: 'a', answer: 'once', waitedMs: 40_000 },
        { type: 'permissionAnswered', name: 'b', answer: 'once', waitedMs: 15_000 },
      ],
      fresh({ permissionWaitMs: 60_000 })
    );
    expect(permissionBudgetMs(state)).toBe(5_000);
    const over = run(
      [{ type: 'permissionAnswered', name: 'c', answer: 'timeout', waitedMs: 10_000 }],
      state
    );
    expect(permissionBudgetMs(over)).toBe(0);
  });
});
