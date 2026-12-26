/**
 * Starting a run under a token limit: an agent's tokens are its owner's, so
 * the owner's limit decides whether a new run is made — whoever asked.
 */

import { useTestDataStore } from '@renkei/db/testing';
import type { QueueProducer } from '@renkei/queue';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { ok } from '@campfhir/safe-functions/helpers';
import { createAgentRun, recordBackgroundCall } from './runs';

const AGENT = '00000000-0000-4000-8000-000000000001';
const MODEL = '00000000-0000-4000-8000-000000000901';

describe('createAgentRun under a token limit', () => {
  const db = useTestDataStore();
  let enqueued: number;
  const producer: QueueProducer = {
    enqueue: async () => {
      enqueued += 1;
      return ok();
    },
  };

  async function spend(subject: string, tokens: number) {
    await db.store.usage.recordLlmCall({
      subject,
      agentId: AGENT,
      runId: null,
      stepId: null,
      purpose: 'run',
      inputTokens: tokens,
      outputTokens: 0,
      cacheReadInputTokens: null,
      cacheWriteInputTokens: null,
      llmModelId: MODEL,
      provider: null,
      model: null,
      durationMs: null,
    });
  }

  function start(ownerSubject: string) {
    return createAgentRun(producer, {
      agentId: AGENT,
      ownerSubject,
      definition: { instructions: 'Do the thing.', tools: [] },
      llmModelId: MODEL,
      triggerId: null,
      triggerKind: 'schedule',
    });
  }

  beforeEach(async () => {
    invalidateSettingsCache();
    enqueued = 0;
    // The spend and the runs name this model and agent, so both must exist.
    await db.store.llmModels.create(MODEL, {
      label: 'Model',
      provider: 'openai',
      model: 'gpt',
      baseUrl: null,
      settings: {},
      encryptedSecrets: '',
      enabled: true,
      isDefault: false,
    });
    await db.store.agents.create({
      id: AGENT,
      ownerSubject: 'ann',
      name: 'Limits',
      instructions: 'Do the thing.',
      tools: [],
      llmModelId: MODEL,
      enabled: true,
      guardrails: null,
      canAskQuestions: false,
      allowedActions: [],
    });
  });
  afterEach(() => {
    invalidateSettingsCache();
  });

  it('with no limit, the run is queued', async () => {
    await spend('ann', 1_000_000);
    expect((await start('ann')).ok).toBe(true);
    expect(enqueued).toBe(1);
  });

  it('an owner at their weekly limit gets no new run, and nothing is queued', async () => {
    await setOrgSettings({ tokenLimitWeekly: 1000 });
    await spend('ann', 1000);
    const result = await start('ann');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.err.type).toBe('TOKEN_LIMIT');
    expect(result.err.message).toMatch(
      /^This bot's owner has reached the weekly token limit \(1K of 1K\)\. It resets /
    );
    expect(enqueued).toBe(0);
  });

  it('another owner under the limit still runs', async () => {
    await setOrgSettings({ tokenLimitWeekly: 1000 });
    await spend('ann', 1000);
    expect((await start('bob')).ok).toBe(true);
  });

  it('an exempt owner runs past the limit', async () => {
    await setOrgSettings({ tokenLimitWeekly: 1000 });
    await spend('ann', 5000);
    await db.store.tokenLimits.setExempt('ann', true, 'olive');
    expect((await start('ann')).ok).toBe(true);
  });

  it('a limit on the run’s model stops it', async () => {
    await setOrgSettings({ modelTokenLimits: { [MODEL]: { weekly: 0, monthly: 500 } } });
    await spend('ann', 500);
    const result = await start('ann');
    expect(result.ok ? null : result.err.type).toBe('TOKEN_LIMIT');
  });
});

describe('createAgentRun names the task', () => {
  const db = useTestDataStore();
  const producer: QueueProducer = { enqueue: async () => ok() };

  async function titleOf(
    input: Pick<Parameters<typeof createAgentRun>[1], 'triggerKind' | 'initialState' | 'title'>
  ) {
    const result = await createAgentRun(producer, {
      agentId: AGENT,
      ownerSubject: 'ann',
      definition: { instructions: 'Do the thing.', tools: [] },
      llmModelId: MODEL,
      triggerId: null,
      ...input,
    });
    if (!result.ok) throw new Error(result.err.type);
    return (await db.store.agentRuns.findForExecution(result.val.runId))?.title;
  }

  beforeEach(async () => {
    invalidateSettingsCache();
    // The runs name this model and agent, so both must exist.
    await db.store.llmModels.create(MODEL, {
      label: 'Model',
      provider: 'openai',
      model: 'gpt',
      baseUrl: null,
      settings: {},
      encryptedSecrets: '',
      enabled: true,
      isDefault: false,
    });
    await db.store.agents.create({
      id: AGENT,
      ownerSubject: 'ann',
      name: 'Names',
      instructions: 'Do the thing.',
      tools: [],
      llmModelId: MODEL,
      enabled: true,
      guardrails: null,
      canAskQuestions: true,
      allowedActions: [],
    });
  });
  afterEach(() => invalidateSettingsCache());

  it('a task asked in a chat is named by what was asked', async () => {
    expect(
      await titleOf({
        triggerKind: 'chat',
        initialState: { message: 'Find the Acme contract\nand say when it renews.' },
      })
    ).toBe('Find the Acme contract');
  });

  it('a name the caller gives wins, tidied to one line', async () => {
    expect(
      await titleOf({
        triggerKind: 'chat',
        initialState: { message: 'Find the Acme contract' },
        title: '  Acme   renewal\n',
      })
    ).toBe('Acme renewal');
  });

  it('a task started on a schedule has no name yet', async () => {
    expect(
      await titleOf({ triggerKind: 'schedule', initialState: { scheduledFor: 'now' } })
    ).toBeNull();
  });
});

describe('a bot’s upkeep on the ledger', () => {
  const db = useTestDataStore();

  it('is the organization’s: in its totals, against nobody’s limit', async () => {
    const recorded = await recordBackgroundCall({
      purpose: 'agent_memory',
      usage: { inputTokens: 900, outputTokens: 100 },
      model: { provider: 'openai', model: 'small', llmModelId: null },
      durationMs: 5,
    });
    expect(recorded.ok).toBe(true);
    const window = { span: { days: 1, endOffsetDays: 0 }, timeZone: 'UTC', now: new Date() };
    expect((await db.store.usage.tokenBreakdown(window, null)).unsplit).toEqual([
      { purpose: 'agent_memory', inputTokens: 900, outputTokens: 100 },
    ]);
    expect(await db.store.tokenLimits.spentBySubjectSince(new Date(0))).toEqual([]);
  });
});
