import {
  askIsLive,
  askPhaseOf,
  botCallsOf,
  orderAskable,
  replyOfAttempts,
  type AskableAgent,
} from './agent-ask-view';

const agent = (id: string, name: string, extra: Partial<AskableAgent> = {}): AskableAgent => ({
  id,
  name,
  description: null,
  ownerName: null,
  onTeam: false,
  inChat: false,
  ...extra,
});

describe('where a task handed to a bot stands', () => {
  it('a queued, running or waiting run is live; an ended one is not', () => {
    expect(askPhaseOf('queued', null, 'Triage').phase).toBe('queued');
    expect(askPhaseOf('running', null, 'Triage')).toEqual({
      phase: 'working',
      status: 'Triage is working on it',
    });
    expect(askIsLive(askPhaseOf('waiting', null, 'Triage').phase)).toBe(true);
    expect(askIsLive(askPhaseOf('succeeded', null, 'Triage').phase)).toBe(false);
  });

  it('a run parked for its owner’s sign-in says so, not that it waits on an approval', () => {
    expect(askPhaseOf('waiting', 'needs-sign-in', 'Triage').status).toBe(
      'Paused until Triage’s owner signs in again'
    );
    expect(askPhaseOf('waiting', null, 'Triage').status).toBe(
      'Waiting for a person to approve or answer Triage'
    );
  });

  it('a waiting task names who it waits for: the owner by name, or "you" to the owner', () => {
    expect(askPhaseOf('waiting', null, 'Triage', 'Ada Lovelace').status).toBe(
      'Waiting for Ada Lovelace to approve or answer Triage'
    );
    expect(askPhaseOf('waiting', null, 'Triage', 'you').status).toBe(
      'Waiting for you to approve or answer Triage'
    );
    expect(askPhaseOf('waiting', 'needs-sign-in', 'Triage', 'Ada Lovelace').status).toBe(
      'Paused until Ada Lovelace signs in again'
    );
    expect(askPhaseOf('waiting', 'needs-sign-in', 'Triage', 'you').status).toBe(
      'Paused until you sign in again'
    );
  });

  it('nothing to do, a failure and a stop each read as themselves', () => {
    expect(askPhaseOf('stopped', null, 'Triage').phase).toBe('nothing');
    expect(askPhaseOf('failed', 'model', 'Triage').phase).toBe('failed');
    expect(askPhaseOf('canceled', null, 'Triage').phase).toBe('stopped');
  });
});

describe('what the bot answered', () => {
  it('the finishing turn’s result, which the run was told is its reply', () => {
    expect(
      replyOfAttempts([
        { detail: { assistant: 'thinking' } },
        { detail: { finish: 'done', llmSummary: 'Looked it up.', result: 'Ada owns INC-42.' } },
      ])
    ).toBe('Ada owns INC-42.');
  });

  it('the finish summary when the run left no result, and nothing before it finished', () => {
    expect(replyOfAttempts([{ detail: { finish: 'done', llmSummary: 'Done.' } }])).toBe('Done.');
    expect(replyOfAttempts([{ detail: { assistant: 'still going' } }, {}])).toBeNull();
  });
});

describe('the order bots are offered in', () => {
  it('the team in the order it was put together, then own bots, then shared, each by name', () => {
    const ordered = orderAskable([
      agent('1', 'Zed'),
      agent('2', 'Shared', { ownerName: 'Ada' }),
      agent('3', 'Team B', { onTeam: true }),
      agent('4', 'Alpha'),
      agent('5', 'Team A', { onTeam: true }),
    ]);
    expect(ordered.map((a) => a.name)).toEqual(['Team B', 'Team A', 'Alpha', 'Zed', 'Shared']);
  });

  it('a query narrows by name or description, ignoring case', () => {
    const agents = [agent('1', 'Triage', { description: 'Support queue' }), agent('2', 'Billing')];
    expect(orderAskable(agents, 'QUEUE').map((a) => a.name)).toEqual(['Triage']);
    expect(orderAskable(agents, 'bill').map((a) => a.name)).toEqual(['Billing']);
  });
});

describe('what the chat page reads ahead about its bots', () => {
  const call = (id: string, agentId: string, name = 'chat_ask_agent') => ({
    type: 'tool_use' as const,
    id,
    name,
    input: { agent_id: agentId, task: 'Look into it' },
  });
  const result = (toolUseId: string, isError = false) => ({
    type: 'tool_result' as const,
    toolUseId,
    content: 'Handed over',
    ...(isError ? { isError: true } : {}),
  });

  it('reads the asks of calls that went through, and names the bots still waiting for an OK', () => {
    const messages = [
      { blocks: [call('call-1', 'agent-1'), call('call-2', 'agent-2', 'chat_add_bot')] },
      { blocks: [result('call-1')] },
      { blocks: [call('call-3', 'agent-3'), call('call-4', 'agent-2')] },
      { blocks: [result('call-3', true)] },
    ];
    expect(botCallsOf(messages)).toEqual({
      answered: ['call-1'],
      unansweredAgentIds: ['agent-2'],
    });
  });

  it('a thread with no bot in it reads nothing', () => {
    expect(
      botCallsOf([
        {
          blocks: [
            { type: 'text', text: 'Hi' },
            { type: 'tool_use', id: 'call-9', name: 'web_search', input: {} },
          ],
        },
      ])
    ).toEqual({ answered: [], unansweredAgentIds: [] });
  });
});
