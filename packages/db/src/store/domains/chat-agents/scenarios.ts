import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CHAT, SPACE, at, chatWorld, uid } from '../chats/fixtures';

const AGENT = { triage: uid(931), billing: uid(932), bobs: uid(933) };
const RUN = {
  one: uid(941),
  two: uid(942),
  three: uid(943),
  four: uid(944),
  five: uid(945),
  six: uid(946),
};

function agent(id: string, owner: string, name: string) {
  return {
    id,
    owner_subject: owner,
    name,
    instructions: `do ${name}`,
    tools: ['jira_search'],
    enabled: true,
    created_at: at(1),
    updated_at: at(1),
  };
}

function run(id: string, agentId: string, owner: string, minute: number) {
  return {
    id,
    agent_id: agentId,
    owner_subject: owner,
    trigger_kind: 'chat',
    created_at: at(minute),
  };
}

function ask(
  runId: string,
  chatId: string,
  toolUseId: string,
  agentId: string,
  minute: number,
  askedByRunId: string | null = null
) {
  return {
    asked_by_run_id: askedByRunId,
    run_id: runId,
    chat_id: chatId,
    tool_use_id: toolUseId,
    agent_id: agentId,
    asked_by: ANN,
    created_at: at(minute),
  };
}

const fixture = {
  ...chatWorld(),
  agents: [
    agent(AGENT.triage, ANN, 'triage'),
    agent(AGENT.billing, ANN, 'billing'),
    agent(AGENT.bobs, BOB, 'bobs'),
  ],
  agent_runs: [
    run(RUN.one, AGENT.triage, ANN, 20),
    run(RUN.two, AGENT.billing, ANN, 20),
    run(RUN.three, AGENT.triage, ANN, 30),
    run(RUN.four, AGENT.bobs, BOB, 40),
    run(RUN.five, AGENT.billing, ANN, 50),
    run(RUN.six, AGENT.billing, ANN, 50),
  ],
  chat_agent_asks: [
    ask(RUN.three, CHAT.annA, 'toolu_c', AGENT.triage, 30),
    ask(RUN.two, CHAT.annA, 'toolu_b', AGENT.billing, 20),
    ask(RUN.one, CHAT.annA, 'toolu_a', AGENT.triage, 20),
    // invariant: both handoffs from the triage run to billing fall in the same
    // minute.
    ask(RUN.six, CHAT.annA, 'handoff_f', AGENT.billing, 50, RUN.three),
    ask(RUN.five, CHAT.annA, 'handoff_e', AGENT.billing, 50, RUN.three),
  ],
  chat_members: [
    { chat_id: CHAT.annA, agent_id: AGENT.triage, added_by: ANN, created_at: at(22) },
    { chat_id: CHAT.annA, agent_id: AGENT.billing, added_by: ANN, created_at: at(21) },
    { chat_id: CHAT.annB, agent_id: AGENT.bobs, added_by: ANN, created_at: at(21) },
  ],
  space_agents: [
    { space_id: SPACE.annChat, agent_id: AGENT.triage, added_by: ANN, created_at: at(12) },
    { space_id: SPACE.annChat, agent_id: AGENT.billing, added_by: ANN, created_at: at(11) },
    { space_id: SPACE.bobChat, agent_id: AGENT.bobs, added_by: BOB, created_at: at(11) },
  ],
};

/** why: each store stamps the insert time from its own clock. */
const timeless = <T extends { createdAt: Date }>(record: T | null) => {
  if (!record) return null;
  const { createdAt: _createdAt, ...rest } = record;
  return rest;
};

export const chatAgentScenarios: Scenario<DataStore>[] = [
  {
    method: 'chatAgents.recordAsk',
    name: 'a recorded ask reads back by run and by call',
    fixture,
    run: async (store) => {
      await store.chatAgents.recordAsk({
        runId: RUN.four,
        chatId: CHAT.annB,
        toolUseId: 'toolu_z',
        agentId: AGENT.bobs,
        askedBy: ANN,
        askedByRunId: RUN.three,
      });
      return [
        timeless(await store.chatAgents.findAskByRun(RUN.four)),
        (await store.chatAgents.listAsks(CHAT.annB)).map(timeless),
      ];
    },
  },
  {
    method: 'chatAgents.listAsks',
    name: 'oldest first, ties by run id; another chat has none',
    fixture,
    run: async (store) => [
      await store.chatAgents.listAsks(CHAT.annA),
      await store.chatAgents.listAsks(CHAT.annB),
    ],
  },
  {
    method: 'chatAgents.findAskByRun',
    name: 'the ask behind a run; a run no chat started has none',
    fixture,
    run: async (store) => [
      await store.chatAgents.findAskByRun(RUN.two),
      await store.chatAgents.findAskByRun(RUN.four),
    ],
  },
  {
    method: 'chatAgents.findAskByCall',
    name: 'by chat and call id; the same call id in another chat is not it',
    fixture,
    run: async (store) => [
      await store.chatAgents.findAskByCall(CHAT.annA, 'toolu_c'),
      await store.chatAgents.findAskByCall(CHAT.annB, 'toolu_c'),
    ],
  },
  {
    method: 'chatAgents.listHandoffs',
    name: 'what a run handed on, oldest first, ties by run id; a run that handed nothing on has none',
    fixture,
    run: async (store) => [
      await store.chatAgents.listHandoffs(RUN.three),
      await store.chatAgents.listHandoffs(RUN.one),
    ],
  },
  {
    method: 'chatAgents.listMembers',
    name: 'in the order added; each chat its own',
    fixture,
    run: async (store) => [
      await store.chatAgents.listMembers(CHAT.annA),
      await store.chatAgents.listMembers(CHAT.annB),
      await store.chatAgents.listMembers(CHAT.catPrivate),
    ],
  },
  {
    method: 'chatAgents.addMember',
    name: 'added once; a second add is refused and changes nothing',
    fixture,
    run: async (store) => {
      const first = await store.chatAgents.addMember(CHAT.annB, AGENT.triage, ANN);
      const again = await store.chatAgents.addMember(CHAT.annA, AGENT.triage, BOB);
      return {
        first,
        again,
        b: (await store.chatAgents.listMembers(CHAT.annB)).map(timeless),
        a: await store.chatAgents.listMembers(CHAT.annA),
      };
    },
  },
  {
    method: 'chatAgents.removeMember',
    name: 'taken out of that chat only; taking it out again says so',
    fixture,
    run: async (store) => [
      await store.chatAgents.removeMember(CHAT.annA, AGENT.billing),
      await store.chatAgents.removeMember(CHAT.annA, AGENT.billing),
      await store.chatAgents.listMembers(CHAT.annA),
      await store.chatAgents.listMembers(CHAT.annB),
    ],
  },
  {
    method: 'chatAgents.listSpaceAgents',
    name: 'in the order added; each space its own',
    fixture,
    run: async (store) => [
      await store.chatAgents.listSpaceAgents(SPACE.annChat),
      await store.chatAgents.listSpaceAgents(SPACE.annCode),
    ],
  },
  {
    method: 'chatAgents.addSpaceAgent',
    name: 'added once; a second add is refused and changes nothing',
    fixture,
    run: async (store) => {
      const first = await store.chatAgents.addSpaceAgent(SPACE.annCode, AGENT.triage, ANN);
      const again = await store.chatAgents.addSpaceAgent(SPACE.annChat, AGENT.triage, BOB);
      return {
        first,
        again,
        code: (await store.chatAgents.listSpaceAgents(SPACE.annCode)).map(timeless),
        chat: await store.chatAgents.listSpaceAgents(SPACE.annChat),
      };
    },
  },
  {
    method: 'chatAgents.findSpaceAgent',
    name: 'the bot on that team; null for one that is not on it',
    fixture,
    run: async (store) => [
      await store.chatAgents.findSpaceAgent(SPACE.annChat, AGENT.billing),
      await store.chatAgents.findSpaceAgent(SPACE.bobChat, AGENT.triage),
    ],
  },
  {
    method: 'chatAgents.setSpaceAgentGrants',
    name: 'set for one bot of one space; a bot off the team is refused',
    fixture,
    run: async (store) => [
      await store.chatAgents.setSpaceAgentGrants(SPACE.annChat, AGENT.billing, {
        mayWrite: true,
        mayUseGit: false,
      }),
      await store.chatAgents.setSpaceAgentGrants(SPACE.bobChat, AGENT.triage, {
        mayWrite: true,
        mayUseGit: true,
      }),
      await store.chatAgents.listSpaceAgents(SPACE.annChat),
      await store.chatAgents.listSpaceAgents(SPACE.bobChat),
    ],
  },
  {
    method: 'chatAgents.removeSpaceAgent',
    name: 'removed from that space only; removing again says so',
    fixture,
    run: async (store) => [
      await store.chatAgents.removeSpaceAgent(SPACE.annChat, AGENT.billing),
      await store.chatAgents.removeSpaceAgent(SPACE.annChat, AGENT.billing),
      await store.chatAgents.listSpaceAgents(SPACE.annChat),
      await store.chatAgents.listSpaceAgents(SPACE.bobChat),
    ],
  },
];
