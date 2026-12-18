import type { AgentAskView } from '@/lib/chat/agent-ask-view';
import {
  agentAskCardFromPage,
  agentAskCardReducer,
  agentAskCardView,
  initialAgentAskCard,
  nextCheckDelay,
  shouldPoll,
  type AgentAskCardAction,
} from './agent-ask-card.model';

const ask = (patch: Partial<AgentAskView> = {}): AgentAskView => ({
  runId: 'run-1',
  agentId: 'agent-1',
  agentName: 'Triage',
  phase: 'working',
  status: 'Triage is working on it',
  reply: null,
  pending: null,
  runPath: '/agents/agent-1/runs/run-1',
  askedAt: '2026-11-17T10:00:00.000Z',
  finishedAt: null,
  handoffs: [],
  ...patch,
});

const fold = (actions: AgentAskCardAction[]) =>
  actions.reduce(agentAskCardReducer, initialAgentAskCard);
const input = { agent_id: 'agent-1', task: 'Look into INC-42 and say who owns it' };
const done = { state: 'done' as const, input, result: { content: 'Triage has the task' } };

describe('a bot’s card in the thread', () => {
  it('waits for the person’s OK before anything is handed over, and does not ask the server', () => {
    const view = agentAskCardView({ state: 'waiting', input, result: null }, initialAgentAskCard);
    expect(view.title).toBe('Ask a bot?');
    expect(view.task).toBe('Look into INC-42 and say who owns it');
    expect(shouldPoll('waiting', initialAgentAskCard)).toBe(false);
  });

  it('a refused ask says why, in the server’s words', () => {
    const view = agentAskCardView(
      {
        state: 'done',
        input,
        result: { content: 'Triage is turned off, so it cannot be asked.', isError: true },
      },
      initialAgentAskCard
    );
    expect(view).toMatchObject({ title: 'The bot was not asked', tone: 'failed' });
    expect(view.line).toContain('turned off');
  });

  it('once handed over it keeps checking while the bot works', () => {
    const state = fold([{ type: 'loaded', ask: ask() }]);
    const view = agentAskCardView(done, state);
    expect(view).toMatchObject({ title: 'Triage', line: 'Triage is working on it', busy: true });
    expect(view.replyTo).toBeNull();
    expect(shouldPoll('done', state)).toBe(true);
  });

  it('a run waiting on an approval reads as waiting, and is still checked on', () => {
    const state = fold([
      {
        type: 'loaded',
        ask: ask({ phase: 'waiting', status: 'Waiting for a person to approve or answer Triage' }),
      },
    ]);
    expect(agentAskCardView(done, state).tone).toBe('waiting');
    expect(shouldPoll('done', state)).toBe(true);
  });

  it('the reply shows under the request, checking stops, and the person can write back', () => {
    const state = fold([
      {
        type: 'loaded',
        ask: ask({ phase: 'replied', status: 'Triage replied', reply: 'Ada owns it.' }),
      },
    ]);
    const view = agentAskCardView(done, state);
    expect(view).toMatchObject({ reply: 'Ada owns it.', tone: 'done', busy: false });
    expect(view.replyTo).toMatchObject({ id: 'agent-1', name: 'Triage' });
    expect(view.runPath).toBe('/agents/agent-1/runs/run-1');
    expect(shouldPoll('done', state)).toBe(false);
  });

  it('a failed check keeps the last status and says the check failed', () => {
    const state = fold([
      { type: 'loaded', ask: ask() },
      { type: 'loadFailed', message: 'Could not reach the server', notFound: false },
    ]);
    expect(agentAskCardView(done, state).line).toBe(
      'Triage is working on it · Could not reach the server'
    );
    expect(shouldPoll('done', state)).toBe(true);
  });

  it('a run that is gone stops the checking and says so', () => {
    const state = fold([{ type: 'loadFailed', message: 'No bot was asked', notFound: true }]);
    expect(agentAskCardView(done, state).line).toBe('This bot’s task is no longer there to show.');
    expect(shouldPoll('done', state)).toBe(false);
  });

  it('a bot the chat wants to bring in is named while the person decides', () => {
    const view = agentAskCardView(
      { name: 'chat_add_bot', state: 'waiting', input, result: null },
      initialAgentAskCard,
      'Triage'
    );
    expect(view).toMatchObject({ title: 'Triage', agentId: 'agent-1', tone: 'waiting' });
    expect(view.line).toContain('Not in this chat yet');
  });

  it('a bot brought in by the call is announced as having joined', () => {
    const state = fold([{ type: 'loaded', ask: ask() }]);
    expect(agentAskCardView({ ...done, name: 'chat_add_bot' }, state).joined).toBe(
      'Triage joined the chat'
    );
    expect(agentAskCardView({ ...done, name: 'chat_ask_agent' }, state).joined).toBeNull();
  });

  it('what it handed on to another bot shows under it, and is checked on until that bot is done too', () => {
    const handoff = ask({
      runId: 'run-2',
      agentId: 'agent-2',
      agentName: 'Scheduler',
      status: 'Scheduler is working on it',
      runPath: '/agents/agent-2/runs/run-2',
    });
    const state = fold([
      {
        type: 'loaded',
        ask: ask({
          phase: 'replied',
          status: 'Triage replied',
          reply: 'Done.',
          handoffs: [handoff],
        }),
      },
    ]);
    const view = agentAskCardView(done, state);
    expect(view.handoffs).toEqual([
      {
        runId: 'run-2',
        agentId: 'agent-2',
        name: 'Scheduler',
        line: 'Scheduler is working on it',
        busy: true,
        tone: 'neutral',
        badge: 'blue',
        reply: null,
        pending: null,
        runPath: '/agents/agent-2/runs/run-2',
      },
    ]);
    expect(shouldPoll('done', state)).toBe(true);
  });

  it('what it is waiting on a person for rides on the card, to be decided in the thread', () => {
    const pending = {
      kind: 'approval' as const,
      cardId: 'card-1',
      decider: 'you',
      headline: 'Send the follow-up',
      lines: ['Tell Grace the call moved to Thursday.'],
      details: [],
    };
    const state = fold([
      { type: 'loaded', ask: ask({ phase: 'waiting', status: 'Waiting for you', pending }) },
    ]);
    expect(agentAskCardView(done, state).pending).toEqual(pending);
    expect(agentAskCardView(done, state).tone).toBe('waiting');
  });

  it('checks at once the first time, then every few seconds', () => {
    expect(nextCheckDelay(initialAgentAskCard, 5000)).toBe(0);
    expect(nextCheckDelay(fold([{ type: 'loaded', ask: ask() }]), 5000)).toBe(5000);
  });

  it('a decision made on the card has it look at the bot right away, once', () => {
    const decided = fold([{ type: 'loaded', ask: ask({ phase: 'waiting' }) }, { type: 'decided' }]);
    expect(nextCheckDelay(decided, 5000)).toBe(0);
    const looked = agentAskCardReducer(decided, { type: 'loaded', ask: ask() });
    expect(nextCheckDelay(looked, 5000)).toBe(5000);
  });

  it('a finished ask loaded with the page shows the answer without asking the server', () => {
    const state = agentAskCardFromPage(
      ask({ phase: 'replied', status: 'Triage replied', reply: 'Ada owns it.' })
    );
    const view = agentAskCardView(done, state);
    expect(view).toMatchObject({ reply: 'Ada owns it.', line: 'Triage replied', badge: 'green' });
    expect(view.working).toBe(false);
    expect(shouldPoll('done', state)).toBe(false);
  });

  it('a bot still at work when the page loaded is looked at again after the usual wait, not at once', () => {
    const state = agentAskCardFromPage(ask());
    expect(agentAskCardView(done, state)).toMatchObject({ working: true, badge: 'blue' });
    expect(shouldPoll('done', state)).toBe(true);
    expect(nextCheckDelay(state, 5000)).toBe(5000);
  });

  it('a call the page found no task for says so at once and does not ask', () => {
    const state = agentAskCardFromPage(null);
    expect(agentAskCardView(done, state).line).toBe('This bot’s task is no longer there to show.');
    expect(shouldPoll('done', state)).toBe(false);
  });

  it('a call the page did not read asks the server at once', () => {
    const state = agentAskCardFromPage(undefined);
    expect(shouldPoll('done', state)).toBe(true);
    expect(nextCheckDelay(state, 5000)).toBe(0);
  });

  it('the task reads as a message to the bot, by name once it is known', () => {
    expect(
      agentAskCardView({ state: 'waiting', input, result: null }, initialAgentAskCard).to
    ).toBe('To a bot');
    expect(
      agentAskCardView({ state: 'waiting', input, result: null }, initialAgentAskCard, 'Triage').to
    ).toBe('To Triage');
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: ask() }])).to).toBe('To Triage');
  });

  it('a short task is shown whole, with no Show more', () => {
    const view = agentAskCardView(done, initialAgentAskCard);
    expect(view).toMatchObject({ taskLong: false, taskClamped: false });
  });

  it('a long task is clamped until Show more, and Show less clamps it again', () => {
    const long = { ...done, input: { agent_id: 'agent-1', task: 'Check the deploy. '.repeat(30) } };
    const lines = { ...done, input: { agent_id: 'agent-1', task: 'one\ntwo\nthree\nfour\nfive' } };
    expect(agentAskCardView(lines, initialAgentAskCard).taskClamped).toBe(true);
    expect(agentAskCardView(long, initialAgentAskCard)).toMatchObject({
      taskLong: true,
      taskClamped: true,
    });
    const opened = fold([{ type: 'toggleTask' }]);
    expect(agentAskCardView(long, opened)).toMatchObject({ taskLong: true, taskClamped: false });
    expect(
      agentAskCardView(long, agentAskCardReducer(opened, { type: 'toggleTask' })).taskClamped
    ).toBe(true);
  });

  it('opening the task does not get lost when the bot is checked on again', () => {
    const state = fold([{ type: 'toggleTask' }, { type: 'loaded', ask: ask() }]);
    expect(state.taskOpen).toBe(true);
  });

  it('while the bot works and has said nothing, its message shows it working; an answer replaces that', () => {
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: ask() }])).working).toBe(true);
    const queued = ask({ phase: 'queued', status: 'Waiting for Triage to pick this up' });
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: queued }])).working).toBe(true);
    const waiting = ask({ phase: 'waiting', status: 'Waiting for you' });
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: waiting }]))).toMatchObject({
      working: false,
      badge: 'amber',
    });
    const replied = ask({ phase: 'replied', status: 'Triage replied', reply: 'Ada owns it.' });
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: replied }])).working).toBe(false);
  });

  it('a bot that could not finish says so in red', () => {
    const failed = ask({ phase: 'failed', status: 'Triage could not finish this' });
    expect(agentAskCardView(done, fold([{ type: 'loaded', ask: failed }]))).toMatchObject({
      line: 'Triage could not finish this',
      badge: 'red',
      tone: 'failed',
    });
  });
});
