/**
 * The sweep that wakes a code chat for what arrived on a pull request it
 * subscribed to, on a test database with the turn opener faked: one turn
 * per chat for all its waiting events, the instruction opened under the
 * chat's key, a running chat keeping its events for later, and a chat
 * that is gone marking them skipped.
 */

jest.mock('@/lib/chat/chat-keys', () => ({
  chatCipherById: jest.fn(async () =>
    jest.requireActual('@/lib/chat/content-crypto').resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    })
  ),
}));
jest.mock('@/lib/chat/start-turn', () => ({ startChatTurn: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { patchCodeWatchPrefs } from '@renkei/user-prefs';
import { resourceCipher } from '@/lib/chat/content-crypto';
import type { OpenWakeTurn } from '@/lib/chat/tasks/wake';
import { firePendingPrWakes } from './pr-wakes';

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});
const ANN = 'ann';

useTestDataStore();

let PROJECT: string;

// The code project the chats and the watches belong to.
beforeEach(async () => {
  PROJECT = await getDataStore().chatProjects.create({
    ownerSubject: ANN,
    name: 'Site',
    description: null,
    toolConfig: null,
  });
});

async function chatOf(owner: string): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: owner,
    projectId: PROJECT,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

/** Subscribe the chat to pull request `prNumber`, as code_pr_subscribe does; the subscription's id. */
async function subscribe(chatId: string | null, prNumber: number, instruction: string | null) {
  const key = {
    provider: 'github',
    repoFullName: 'acme/site',
    prNumber,
    subscriberSubject: ANN,
  };
  const sealed = instruction ? cipher.seal(instruction) : null;
  await getDataStore().codeProjects.savePrSubscription({
    ...key,
    projectId: PROJECT,
    chatId,
    watchPipelines: true,
    watchReviews: true,
    wakeChat: true,
    autoMerge: false,
    instructionSealed: sealed && sealed.ok ? sealed.val : null,
    expiresAt: new Date(Date.now() + 60_000),
    sourceBranch: null,
  });
  return (await getDataStore().codeProjects.getActivePrSubscription(key))!.id;
}

async function arrive(
  subscriptionId: string,
  runId: string,
  kind: 'pipeline' | 'review',
  conclusion: string
) {
  await getDataStore().codeProjects.recordPrPipelineEvent({
    subscriptionId,
    providerRunId: runId,
    conclusion,
    rawPayload: {},
    actionTaken: null,
    kind,
    detail: kind === 'review' ? { reviewer: 'erin' } : { workflow: 'CI' },
    wakeState: 'pending',
  });
}

function opener(answer: Awaited<ReturnType<OpenWakeTurn>> = { ok: true }) {
  const calls: Parameters<OpenWakeTurn>[0][] = [];
  const open: OpenWakeTurn = async (input) => {
    calls.push(input);
    return answer;
  };
  return { open, calls };
}

describe('firePendingPrWakes', () => {
  it('wakes a chat once for everything waiting on it, as its owner, with the instruction', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 42, 'Fix it when red.');
    await arrive(subscription, 'run-1', 'pipeline', 'failure');
    await arrive(subscription, 'review-1', 'review', 'changes_requested');
    const { open, calls } = opener();

    expect(await firePendingPrWakes(open)).toBe(1);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ chatId, session: { subject: ANN, roles: [] } });
    expect(calls[0]!.text).toContain('The pipeline “CI” failed.');
    expect(calls[0]!.text).toContain('erin requested changes.');
    expect(calls[0]!.text).toContain('“Fix it when red.”');
    expect(calls[0]!.text).toContain('1 of 3');
    expect(await getDataStore().codeProjects.listPendingPrWakes(10)).toEqual([]);
    expect(await firePendingPrWakes(open)).toBe(0);
  });

  it('keeps the events waiting while the chat is still answering something else', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 42, null);
    await arrive(subscription, 'run-1', 'pipeline', 'success');

    expect(await firePendingPrWakes(opener({ ok: false, running: true }).open)).toBe(0);
    expect(await getDataStore().codeProjects.listPendingPrWakes(10)).toHaveLength(1);

    const { open, calls } = opener();
    expect(await firePendingPrWakes(open)).toBe(1);
    expect(calls[0]!.text).toContain('No instruction was given');
  });

  it('a watch the person stopped tells the chat so, after whatever was still waiting', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 42, null);
    await arrive(subscription, 'run-1', 'pipeline', 'success');
    await getDataStore().codeProjects.recordPrPipelineEvent({
      subscriptionId: subscription,
      providerRunId: 'stopped:now',
      conclusion: 'stopped',
      rawPayload: {},
      actionTaken: null,
      kind: 'stopped',
      wakeState: 'pending',
    });
    await getDataStore().codeProjects.cancelPrSubscription({
      provider: 'github',
      repoFullName: 'acme/site',
      prNumber: 42,
      subscriberSubject: ANN,
    });
    const { open, calls } = opener();

    expect(await firePendingPrWakes(open)).toBe(1);

    expect(calls).toHaveLength(1);
    const text = calls[0]!.text;
    expect(text).toContain('The pipeline “CI” passed.');
    expect(text).toContain('The person stopped this chat watching pull request #42 (acme/site)');
    expect(text.indexOf('passed')).toBeLessThan(text.indexOf('The person stopped'));
  });

  it('a stop with nothing else waiting is the whole note', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 7, 'Fix it when red.');
    await getDataStore().codeProjects.recordPrPipelineEvent({
      subscriptionId: subscription,
      providerRunId: 'stopped:now',
      conclusion: 'stopped',
      rawPayload: {},
      actionTaken: null,
      kind: 'stopped',
      wakeState: 'pending',
    });
    const { open, calls } = opener();

    expect(await firePendingPrWakes(open)).toBe(1);

    expect(calls[0]!.text).toMatch(/^The person stopped this chat watching pull request #7/);
    expect(calls[0]!.text).not.toContain('Update on pull request');
  });

  it('a failed pipeline with no instruction is for reporting, until the person’s settings allow a fix', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 42, null);
    await arrive(subscription, 'run-1', 'pipeline', 'failure');
    const first = opener();
    await firePendingPrWakes(first.open);
    expect(first.calls[0]!.text).toContain('Change nothing and merge nothing');

    // Switched on after the chat subscribed: it applies to the watch already running.
    await patchCodeWatchPrefs(ANN, { fixFailures: true });
    await arrive(subscription, 'run-2', 'pipeline', 'failure');
    const second = opener();
    await firePendingPrWakes(second.open);
    expect(second.calls[0]!.text).toContain('settings let you fix a failing pipeline');
  });

  it('skips the events of a subscription whose chat is gone', async () => {
    const chatId = await chatOf(ANN);
    const subscription = await subscribe(chatId, 42, null);
    await arrive(subscription, 'run-1', 'pipeline', 'failure');
    // Deleting the chat leaves the watch with no chat (the reference is set null).
    expect(await getDataStore().chats.delete(ANN, chatId)).toBe(true);
    const { open, calls } = opener();

    expect(await firePendingPrWakes(open)).toBe(0);

    expect(calls).toHaveLength(0);
    const [event] = await getDataStore().codeProjects.listPrEvents(subscription, 1);
    expect(event!.wakeState).toBe('skipped');
  });
});
