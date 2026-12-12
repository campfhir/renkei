/**
 * Bots working together (teammates.ts), on the memory store: who a run may
 * hand part of its task to, and what a hand-off leaves behind.
 */

import { randomUUID } from 'node:crypto';
import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
} from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import { invalidateSettingsCache } from '@renkei/settings';
import { agentDefinitionOf } from '@renkei/agents';
import { createAgentRun } from '@renkei/agents/runs';
import { ok } from '@campfhir/safe-functions/helpers';
import { HANDBACK_CALL, handToTeammate, loadRunTeam } from './teammates';

const ADA = 'ada';
const GRACE = 'grace';

describe('a bot’s teammates', () => {
  let store: MemoryDataStore;
  let enqueued: number;
  const producer: QueueProducer = {
    enqueue: async () => {
      enqueued += 1;
      return ok();
    },
  };

  beforeEach(() => {
    store = createMemoryDataStore();
    registerDataStore(store);
    invalidateSettingsCache();
    enqueued = 0;
  });
  afterEach(() => resetDataStore());

  async function bot(
    ownerSubject: string,
    name: string,
    patch: { enabled?: boolean; teammates?: string[] } = {}
  ): Promise<string> {
    const id = randomUUID();
    await store.agents.create({
      id,
      ownerSubject,
      name,
      instructions: `## Goal\n\nBe ${name}.`,
      tools: [],
      llmModelId: null,
      enabled: patch.enabled ?? true,
      guardrails: null,
      canAskQuestions: false,
      allowedActions: [],
      teammates: patch.teammates ?? [],
    });
    return id;
  }

  /** A run of `agentId`, started the way the app starts one. */
  async function runOf(agentId: string, kind: 'chat' | 'manual', by: string) {
    const agent = await store.agents.find(agentId);
    if (!agent) throw new Error('no such bot');
    const made = await createAgentRun(producer, {
      agentId,
      ownerSubject: agent.ownerSubject,
      definition: agentDefinitionOf(agent),
      llmModelId: null,
      triggerId: null,
      triggerKind: kind,
      triggeredBySubject: by,
    });
    if (!made.ok) throw new Error('run not made');
    return { id: made.val.runId, agentId, ownerSubject: agent.ownerSubject };
  }

  /** Ada asks `agentId` in a chat that holds `members`. */
  async function askedInChat(agentId: string, members: string[]) {
    const chatId = await store.chats.create({
      ownerSubject: ADA,
      projectId: null,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: false,
    });
    for (const member of members) await store.chatAgents.addMember(chatId, member, ADA);
    const run = await runOf(agentId, 'chat', ADA);
    await store.chatAgents.recordAsk({
      runId: run.id,
      chatId,
      toolUseId: 'call-1',
      agentId,
      askedBy: ADA,
    });
    return { run, chatId };
  }

  it('asked in a chat, a bot’s teammates are the other bots in that chat', async () => {
    const triage = await bot(ADA, 'Triage');
    const scheduler = await bot(ADA, 'Scheduler');
    await bot(ADA, 'Not in the chat');
    const { run } = await askedInChat(triage, [triage, scheduler]);
    const team = await loadRunTeam(run, []);
    expect(team.teammates.map((mate) => mate.name)).toEqual(['Scheduler']);
    expect(team.chat).not.toBeNull();
  });

  it('a bot in the chat that the person who asked could not ask themselves is no teammate', async () => {
    const triage = await bot(ADA, 'Triage');
    const stranger = await bot(GRACE, 'Graces bot');
    const { run } = await askedInChat(triage, [triage, stranger]);
    expect((await loadRunTeam(run, [])).teammates).toEqual([]);
  });

  it('a bot someone shared with the person who asked is a teammate, named as its owner’s', async () => {
    const triage = await bot(ADA, 'Triage');
    const shared = await bot(GRACE, 'Billing');
    await store.agents.upsertGrant({
      id: randomUUID(),
      agentId: shared,
      granteeSubject: ADA,
      ownerSubject: GRACE,
      expiresAt: null,
      access: 'ask',
      changes: 'ask',
    });
    const { run } = await askedInChat(triage, [triage, shared]);
    const [mate] = (await loadRunTeam(run, [])).teammates;
    expect(mate).toMatchObject({ name: 'Billing', ownerName: 'someone else' });
  });

  it('outside a chat its teammates are the owner’s own bots it works with, switched on', async () => {
    const scheduler = await bot(ADA, 'Scheduler');
    const off = await bot(ADA, 'Asleep', { enabled: false });
    const foreign = await bot(GRACE, 'Graces bot');
    const triage = await bot(ADA, 'Triage', { teammates: [scheduler, off, foreign] });
    const run = await runOf(triage, 'manual', ADA);
    const team = await loadRunTeam(run, [scheduler, off, foreign, triage]);
    expect(team.teammates.map((mate) => mate.name)).toEqual(['Scheduler']);
    expect(team.chat).toBeNull();
  });

  it('a hand-off in a chat starts the teammate’s task and keeps it under the bot that handed it on', async () => {
    const triage = await bot(ADA, 'Triage');
    const scheduler = await bot(ADA, 'Scheduler');
    const { run, chatId } = await askedInChat(triage, [triage, scheduler]);
    const team = await loadRunTeam(run, []);
    const before = enqueued;
    const outcome = await handToTeammate({
      producer,
      run,
      agentName: 'Triage',
      team,
      teammateId: scheduler,
      task: 'Find a slot on Thursday.',
      replyTo: 'person',
      toolUseId: 'use-1',
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.text).toContain('Scheduler has the task');
    expect(enqueued).toBe(before + 1);
    const [handoff] = await store.chatAgents.listHandoffs(run.id);
    expect(handoff).toMatchObject({ chatId, agentId: scheduler, askedBy: ADA });

    // The same call again (a replayed turn) hands nothing over twice.
    await handToTeammate({
      producer,
      run,
      agentName: 'Triage',
      team,
      teammateId: scheduler,
      task: 'Find a slot on Thursday.',
      replyTo: 'person',
      toolUseId: 'use-1',
    });
    expect(enqueued).toBe(before + 1);
    expect(await store.chatAgents.listHandoffs(run.id)).toHaveLength(1);
  });

  it('a hand-off whose answer comes back names the task to wait on, and tells the teammate who it answers', async () => {
    const triage = await bot(ADA, 'Triage');
    const scheduler = await bot(ADA, 'Scheduler');
    const { run } = await askedInChat(triage, [triage, scheduler]);
    const outcome = await handToTeammate({
      producer,
      run,
      agentName: 'Triage',
      team: await loadRunTeam(run, []),
      teammateId: scheduler,
      task: 'Which slots are free on Thursday?',
      replyTo: 'me',
      toolUseId: 'use-1',
    });
    if (!('runId' in outcome)) throw new Error(outcome.text);
    const [handoff] = await store.chatAgents.listHandoffs(run.id);
    // Kept beside the chat under its own kind of call: nobody is told when it answers.
    expect(handoff.runId).toBe(outcome.runId);
    expect(handoff.toolUseId).toBe(`${HANDBACK_CALL}use-1`);
    const theirs = await store.agentRuns.findForExecution(outcome.runId);
    expect(JSON.stringify(theirs?.initialState)).toContain('waiting for your answer');
  });

  it('a teammate cannot hand the task back to a bot already in the chain', async () => {
    const triage = await bot(ADA, 'Triage');
    const scheduler = await bot(ADA, 'Scheduler');
    const { run } = await askedInChat(triage, [triage, scheduler]);
    await handToTeammate({
      producer,
      run,
      agentName: 'Triage',
      team: await loadRunTeam(run, []),
      teammateId: scheduler,
      task: 'Find a slot.',
      replyTo: 'person',
      toolUseId: 'use-1',
    });
    const [handoff] = await store.chatAgents.listHandoffs(run.id);
    const schedulerRun = { id: handoff.runId, agentId: scheduler, ownerSubject: ADA };
    const back = await handToTeammate({
      producer,
      run: schedulerRun,
      agentName: 'Scheduler',
      team: await loadRunTeam(schedulerRun, []),
      teammateId: triage,
      task: 'Over to you again.',
      replyTo: 'person',
      toolUseId: 'use-2',
    });
    expect(back.ok).toBe(false);
    expect(back.text).toContain('already worked earlier');
  });

  it('a bot that is not a teammate is refused, with who the teammates are', async () => {
    const triage = await bot(ADA, 'Triage');
    const scheduler = await bot(ADA, 'Scheduler');
    const outsider = await bot(ADA, 'Outsider');
    const { run } = await askedInChat(triage, [triage, scheduler]);
    const outcome = await handToTeammate({
      producer,
      run,
      agentName: 'Triage',
      team: await loadRunTeam(run, []),
      teammateId: outsider,
      task: 'Do this.',
      replyTo: 'person',
      toolUseId: 'use-1',
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.text).toContain('Scheduler');
  });
});
