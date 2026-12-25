import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-e${String(n).padStart(11, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 9, minute));

const fixture = {
  chats: [{ id: id(1), owner_subject: 'ann' }],
  agents: [{ id: id(2), owner_subject: 'ann', name: 'sweeper' }],
  agent_runs: [{ id: id(3), agent_id: id(2), owner_subject: 'ann', trigger_kind: 'manual' }],
  tool_script_runs: [
    {
      id: id(10),
      chat_id: id(1),
      call_id: 'toolu_chat',
      spec: 'sealed:chat-spec',
      deadline_at: at(60),
      created_at: at(0),
      updated_at: at(0),
    },
    {
      id: id(11),
      agent_run_id: id(3),
      call_id: 'toolu_bot',
      spec: 'sealed:bot-spec',
      deadline_at: at(30),
      created_at: at(1),
      updated_at: at(1),
    },
  ],
  tool_script_checkpoints: [
    { run_id: id(10), key: 'Reading', name: 'Reading', value: 's:2', bytes: 1, created_at: at(3) },
    { run_id: id(10), key: 'Finding', name: 'Finding', value: 's:1', bytes: 1, created_at: at(2) },
    { run_id: id(10), key: 'Alike', name: 'Alike', value: 's:3', bytes: 1, created_at: at(3) },
  ],
};

/** A run without what the database stamps. */
const shown = <T extends { id: string; createdAt: Date; updatedAt: Date } | null>(run: T) =>
  run && { ...run, id: '<id>', createdAt: '<at>', updatedAt: '<at>' };

export const toolScriptRunScenarios: Scenario<DataStore>[] = [
  {
    method: 'toolScriptRuns.create',
    name: 'a chat’s run and a bot’s, each running and found by its call',
    fixture,
    run: async (store) => {
      const chat = await store.toolScriptRuns.create({
        owner: { chatId: id(1) },
        callId: 'toolu_new',
        spec: 'sealed:new',
        deadlineAt: at(90),
      });
      const bot = await store.toolScriptRuns.create({
        owner: { agentRunId: id(3) },
        callId: 'toolu_new',
        spec: 'sealed:new-bot',
        deadlineAt: at(20),
      });
      return {
        chat: shown(chat),
        bot: shown(bot),
        foundAgain:
          (await store.toolScriptRuns.findByCall({ chatId: id(1) }, 'toolu_new'))?.id === chat.id,
      };
    },
  },
  {
    method: 'toolScriptRuns.find',
    name: 'a run by its id; null for none',
    fixture,
    run: async (store) => ({
      found: await store.toolScriptRuns.find(id(10)),
      missing: await store.toolScriptRuns.find(id(99)),
    }),
  },
  {
    method: 'toolScriptRuns.findByCall',
    name: 'by its owner and call: a chat’s call is not a bot run’s',
    fixture,
    run: async (store) => ({
      chat: (await store.toolScriptRuns.findByCall({ chatId: id(1) }, 'toolu_chat'))?.id,
      bot: (await store.toolScriptRuns.findByCall({ agentRunId: id(3) }, 'toolu_bot'))?.id,
      crossed: await store.toolScriptRuns.findByCall({ agentRunId: id(3) }, 'toolu_chat'),
    }),
  },
  {
    method: 'toolScriptRuns.update',
    name: 'changes what is given and counts a pick-up; null for no run',
    fixture,
    run: async (store) => {
      await store.toolScriptRuns.update(id(10), { unsafe: true, resumed: true });
      const ended = await store.toolScriptRuns.update(id(10), {
        status: 'interrupted',
        spec: 'sealed:changed',
        progress: 'sealed:steps',
        resumed: true,
      });
      return {
        ended: ended && { ...ended, updatedAt: '<at>' },
        untouched: (await store.toolScriptRuns.find(id(11)))?.resumes,
        missing: await store.toolScriptRuns.update(id(99), { status: 'failed' }),
      };
    },
  },
  {
    method: 'toolScriptRuns.saveCheckpoint',
    name: 'keeps a step; the same step again replaces its value and keeps its place',
    fixture,
    run: async (store) => {
      await store.toolScriptRuns.saveCheckpoint(id(11), {
        key: 'Totalling',
        name: 'Totalling',
        value: 's:first',
        bytes: 7,
      });
      await store.toolScriptRuns.saveCheckpoint(id(11), {
        key: 'Totalling',
        name: 'Totalling',
        value: 's:second',
        bytes: 8,
      });
      const kept = await store.toolScriptRuns.listCheckpoints(id(11));
      return kept.map(({ createdAt: _createdAt, ...rest }) => rest);
    },
  },
  {
    method: 'toolScriptRuns.listCheckpoints',
    name: 'in the order they were kept, ties by key; none for a run with none',
    fixture,
    run: async (store) => ({
      chat: await store.toolScriptRuns.listCheckpoints(id(10)),
      bot: await store.toolScriptRuns.listCheckpoints(id(11)),
    }),
  },
  {
    method: 'toolScriptRuns.copyCheckpoints',
    name: 'copies a run’s steps to another, leaving one the other already kept',
    fixture: {
      ...fixture,
      tool_script_checkpoints: [
        ...fixture.tool_script_checkpoints,
        {
          run_id: id(11),
          key: 'Finding',
          name: 'Finding',
          value: 's:own',
          bytes: 5,
          created_at: at(9),
        },
      ],
    },
    run: async (store) => ({
      copied: await store.toolScriptRuns.copyCheckpoints(id(10), id(11)),
      now: (await store.toolScriptRuns.listCheckpoints(id(11))).map((kept) => [
        kept.key,
        kept.value,
      ]),
    }),
  },
];
