/**
 * The code_pr_* tools on a test database, as a chat uses them, with the
 * host's reads and merge stubbed: subscribing keeps the instruction sealed
 * under the chat's key and reads back in the status; a closed pull request
 * cannot be watched; the merge is refused by the gate before the host is
 * asked, and goes through when the host reports it green.
 */

jest.mock('./pr-snapshot', () => ({ readPrSnapshot: jest.fn(), hasPipelineConfig: jest.fn() }));
jest.mock('./repo-host', () => ({ hostAdapterFor: jest.fn() }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { createLocalToolSet, type LocalToolContext } from '@/lib/chat/local-tools';
import type { PrSnapshot } from './pr-merge-gate';
import { pullRequestTools } from './pr-tools';

const { readPrSnapshot, hasPipelineConfig } = jest.requireMock<{
  readPrSnapshot: jest.Mock;
  hasPipelineConfig: jest.Mock;
}>('./pr-snapshot');
const { hostAdapterFor } = jest.requireMock<{ hostAdapterFor: jest.Mock }>('./repo-host');
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});
let CHAT = '';
let OTHER_CHAT = '';
let PROJECT = '';

const pr = (extra: Partial<PrSnapshot> = {}): PrSnapshot => ({
  number: 42,
  title: 'Fix the build',
  url: 'https://github.com/acme/site/pull/42',
  state: 'open',
  draft: false,
  sourceBranch: 'fix',
  destinationBranch: 'main',
  headSha: 'abcdef1234567890',
  mergeable: true,
  checks: [{ name: 'CI', state: 'success' }],
  reviews: [],
  ...extra,
});

const context = (extra: Partial<LocalToolContext> = {}): LocalToolContext => ({
  subject: 'ann',
  actor: { subject: 'ann', user: 'Ann', email: 'ann@example.com', actor: 'Ann (ann@example.com)' },
  chatId: CHAT,
  cipher,
  projectId: PROJECT,
  readOnly: false,
  ...extra,
});

function toolsFor(provider = GITHUB) {
  return createLocalToolSet(
    pullRequestTools({ repoProvider: provider, repoFullName: 'acme/site', origin: 'http://test' })
  );
}

async function call(
  name: string,
  input: Record<string, unknown>,
  extra?: Partial<LocalToolContext>,
  provider = GITHUB
) {
  const result = await toolsFor(provider).run(name, input, context(extra));
  return {
    isError: result.isError === true,
    text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
  };
}

useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  readPrSnapshot.mockResolvedValue({ ok: true, pr: pr() });
  hasPipelineConfig.mockResolvedValue(true);
  // Ann's code project, and two chats of hers in it.
  const store = getDataStore();
  PROJECT = await store.chatProjects.create({
    ownerSubject: 'ann',
    name: 'Site',
    description: null,
    toolConfig: null,
    repo: { provider: GITHUB, fullName: 'acme/site', branch: 'main' },
  });
  const chat = () =>
    store.chats.create({
      ownerSubject: 'ann',
      projectId: PROJECT,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: false,
    });
  CHAT = await chat();
  OTHER_CHAT = await chat();
});

const KEY = {
  provider: GITHUB,
  repoFullName: 'acme/site',
  prNumber: 42,
  subscriberSubject: 'ann',
};

describe('code_pr_subscribe', () => {
  it('subscribes this chat with the instruction sealed, which the status reads back', async () => {
    const subscribed = await call('code_pr_subscribe', {
      number: 42,
      instruction: 'Merge it when green.',
    });
    expect(subscribed.isError).toBe(false);
    expect(subscribed.text).toContain('woken when its pipeline finishes or a review is submitted');

    const row = await getDataStore().codeProjects.getActivePrSubscription({
      provider: GITHUB,
      repoFullName: 'acme/site',
      prNumber: 42,
      subscriberSubject: 'ann',
    });
    expect(row).toMatchObject({
      chatId: CHAT,
      projectId: PROJECT,
      watchPipelines: true,
      watchReviews: true,
      wakeChat: true,
      autoMerge: false,
    });
    expect(row!.instructionSealed).not.toContain('Merge it');
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'code.pr.subscribed' })
    );

    const status = await call('code_pr_status', { number: 42 });
    expect(status.text).toContain('This chat is subscribed to its pipelines and reviews, until ');
    expect(status.text).toContain('“Merge it when green.”');
  });

  it('merges on green only when asked, and only while pipelines are watched', async () => {
    await call('code_pr_subscribe', { number: 42, watch: ['reviews'], mergeWhenGreen: true });
    const key = {
      provider: GITHUB,
      repoFullName: 'acme/site',
      prNumber: 42,
      subscriberSubject: 'ann',
    };
    expect(await getDataStore().codeProjects.getActivePrSubscription(key)).toMatchObject({
      watchPipelines: false,
      watchReviews: true,
      autoMerge: false,
    });
    await call('code_pr_subscribe', { number: 42, mergeWhenGreen: true });
    expect(await getDataStore().codeProjects.getActivePrSubscription(key)).toMatchObject({
      autoMerge: true,
    });
  });

  it('refuses a pull request that is no longer open', async () => {
    readPrSnapshot.mockResolvedValue({ ok: true, pr: pr({ state: 'merged' }) });
    const result = await call('code_pr_subscribe', { number: 42 });
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain('merged; there is nothing more to watch');
  });

  it('lasts a week from now unless something arrives', async () => {
    const before = Date.now();
    const subscribed = await call('code_pr_subscribe', { number: 42, watch: ['pipelines'] });
    expect(subscribed.text).toContain('ends on its own after a week');
    const row = await getDataStore().codeProjects.getActivePrSubscription(KEY);
    const week = 7 * 24 * 60 * 60 * 1000;
    expect(row!.expiresAt.getTime()).toBeGreaterThanOrEqual(before + week);
    expect(row!.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + week);
  });

  it('refuses to watch pipelines alone where the branch has none and no check has reported', async () => {
    readPrSnapshot.mockResolvedValue({ ok: true, pr: pr({ checks: [] }) });
    hasPipelineConfig.mockResolvedValue(false);
    const result = await call('code_pr_subscribe', { number: 42, watch: ['pipelines'] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('no pipeline to watch');
    expect(await getDataStore().codeProjects.getActivePrSubscription(KEY)).toBeNull();
  });

  it('watches all the same when a check has reported, the host could not say, or reviews are watched too', async () => {
    hasPipelineConfig.mockResolvedValue(false);
    // A check on the head commit: something runs, whatever the file says.
    expect((await call('code_pr_subscribe', { number: 42, watch: ['pipelines'] })).isError).toBe(
      false
    );
    readPrSnapshot.mockResolvedValue({ ok: true, pr: pr({ checks: [] }) });
    // Reviews can still arrive.
    expect((await call('code_pr_subscribe', { number: 42 })).isError).toBe(false);
    // The host could not be asked: not "none".
    hasPipelineConfig.mockResolvedValue(null);
    expect((await call('code_pr_subscribe', { number: 42, watch: ['pipelines'] })).isError).toBe(
      false
    );
  });

  it('tells a Bitbucket chat the repository needs its webhook', async () => {
    const result = await call('code_pr_subscribe', { number: 42 }, {}, ATLASSIAN_BITBUCKET);
    expect(result.text).toContain('webhook');
  });

  it('is refused in read-only mode', async () => {
    expect(await call('code_pr_subscribe', { number: 42 }, { readOnly: true })).toMatchObject({
      isError: true,
    });
  });
});

describe('code_pr_status', () => {
  it('says a subscription from another chat is there, without its instruction', async () => {
    await call('code_pr_subscribe', { number: 42, instruction: 'Secret plan.' });
    const status = await call('code_pr_status', { number: 42 }, { chatId: OTHER_CHAT });
    expect(status.text).toContain('from another chat');
    expect(status.text).not.toContain('Secret plan.');
  });

  it('lists what arrived, newest first', async () => {
    await call('code_pr_subscribe', { number: 42 });
    const row = await getDataStore().codeProjects.getActivePrSubscription({
      provider: GITHUB,
      repoFullName: 'acme/site',
      prNumber: 42,
      subscriberSubject: 'ann',
    });
    await getDataStore().codeProjects.recordPrPipelineEvent({
      subscriptionId: row!.id,
      providerRunId: 'review:5',
      conclusion: 'approved',
      rawPayload: {},
      actionTaken: null,
      kind: 'review',
      detail: { reviewer: 'erin' },
      wakeState: 'woken',
    });
    const status = await call('code_pr_status', { number: 42 });
    expect(status.text).toContain('review by erin: approved, woke this chat');
  });
});

describe('a pull request that is over', () => {
  it('ends the watch when the status finds it merged or closed', async () => {
    await call('code_pr_subscribe', { number: 42 });
    readPrSnapshot.mockResolvedValue({ ok: true, pr: pr({ state: 'merged' }) });
    const status = await call('code_pr_status', { number: 42 });
    expect(status.text).toContain('It is merged, so this chat has stopped watching it.');
    expect(await getDataStore().codeProjects.getActivePrSubscription(KEY)).toBeNull();
  });

  it('leaves a watch from another chat alone', async () => {
    await call('code_pr_subscribe', { number: 42 });
    readPrSnapshot.mockResolvedValue({ ok: true, pr: pr({ state: 'closed' }) });
    await call('code_pr_status', { number: 42 }, { chatId: OTHER_CHAT });
    expect(await getDataStore().codeProjects.getActivePrSubscription(KEY)).not.toBeNull();
  });
});

describe('code_pr_unsubscribe', () => {
  it('stops watching, and says so when there was nothing to stop', async () => {
    await call('code_pr_subscribe', { number: 42 });
    expect((await call('code_pr_unsubscribe', { number: 42 })).text).toBe(
      'No longer watching #42.'
    );
    expect((await call('code_pr_unsubscribe', { number: 42 })).text).toContain(
      'were not subscribed'
    );
    expect((await call('code_pr_status', { number: 42 })).text).toContain('not subscribed');
  });
});

describe('code_pr_merge', () => {
  it('is refused by the gate before the host is asked', async () => {
    readPrSnapshot.mockResolvedValue({
      ok: true,
      pr: pr({ checks: [{ name: 'CI', state: 'failure' }] }),
    });
    const result = await call('code_pr_merge', { number: 42 });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('“CI”');
    expect(hostAdapterFor).not.toHaveBeenCalled();
  });

  it('merges a green pull request through the host and records it', async () => {
    const mergePullRequest = jest.fn().mockResolvedValue({
      ok: true,
      url: 'https://github.com/acme/site/pull/42',
    });
    hostAdapterFor.mockReturnValue({ mergePullRequest });
    const result = await call('code_pr_merge', { number: 42 });
    expect(result.text).toContain('Merged #42');
    expect(mergePullRequest).toHaveBeenCalledWith('acme/site', 42);
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'code.pr.merged' })
    );
  });

  it('a merged pull request is no longer watched', async () => {
    await call('code_pr_subscribe', { number: 42 });
    hostAdapterFor.mockReturnValue({
      mergePullRequest: jest.fn().mockResolvedValue({ ok: true, url: 'https://x.test/42' }),
    });
    const result = await call('code_pr_merge', { number: 42 });
    expect(result.text).toContain('It is no longer watched.');
    expect(await getDataStore().codeProjects.getActivePrSubscription(KEY)).toBeNull();
  });

  it('passes on the host refusing the merge', async () => {
    hostAdapterFor.mockReturnValue({
      mergePullRequest: jest.fn().mockResolvedValue({ ok: false, error: 'Branch protection.' }),
    });
    const result = await call('code_pr_merge', { number: 42 });
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toContain('Branch protection.');
  });
});
