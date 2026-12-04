/**
 * The pure parsing/classification helpers directly, and the GitHub
 * handlers' full flow (matching → re-read from the host → act → record,
 * marked to wake the chat or not) on the memory store, with host access,
 * the host's reads and the merge stubbed.
 */

jest.mock('./repo-access', () => ({
  resolveGitHubSubjectAccess: jest.fn(),
  resolveBitbucketSubjectAccess: jest.fn(),
}));
jest.mock('./repo-host-lite', () => ({
  readGitHubWorkflowRun: jest.fn(),
  getGitHubReview: jest.fn(),
  mergeGitHubPullRequest: jest.fn(),
  getBitbucketCommitStatusConclusion: jest.fn(),
  getBitbucketReview: jest.fn(),
  mergeBitbucketPullRequest: jest.fn(),
}));
jest.mock('./chat-note', () => ({ insertChatNote: jest.fn() }));
jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
} from '@renkei/db';
import {
  MAX_FAILURE_WAKES,
  createGitHubPrPipelineHandler,
  createGitHubPrReviewHandler,
  isTerminal,
  parseBitbucketRepoFullName,
  parseBitbucketReview,
  parseGitHubReview,
  parseGitHubWorkflowRun,
} from './pr-pipeline-events';
import type { ClaimedEvent } from '../queue';
import { authedFetch } from '@renkei/delegate-client';

/** A grant fetcher stand-in: the code under test only passes it through. */
const auth = authedFetch(async () => new Response(), 'github:tenant-1:alice');

const { resolveGitHubSubjectAccess: mockResolveGitHub } = jest.requireMock<{
  resolveGitHubSubjectAccess: jest.Mock;
}>('./repo-access');
const {
  readGitHubWorkflowRun: mockRun,
  getGitHubReview: mockReview,
  mergeGitHubPullRequest: mockMerge,
} = jest.requireMock<{
  readGitHubWorkflowRun: jest.Mock;
  getGitHubReview: jest.Mock;
  mergeGitHubPullRequest: jest.Mock;
}>('./repo-host-lite');

/** GitHub reports the run with this conclusion. */
function runIs(conclusion: string): void {
  mockRun.mockResolvedValue({
    conclusion,
    name: 'CI',
    url: 'https://github.com/acme/site/actions/runs/999',
  });
}
const { insertChatNote: mockInsertChatNote } = jest.requireMock<{ insertChatNote: jest.Mock }>(
  './chat-note'
);

describe('isTerminal', () => {
  it('is true for success and failure, false for anything mid-flight or unrecognized', () => {
    expect(isTerminal('success')).toBe(true);
    expect(isTerminal('failure')).toBe(true);
    expect(isTerminal('running')).toBe(false);
    expect(isTerminal('pending')).toBe(false);
    expect(isTerminal('other')).toBe(false);
  });
});

describe('parseGitHubWorkflowRun', () => {
  it('reads the repo, run id and attached PR numbers from a completed run', () => {
    expect(
      parseGitHubWorkflowRun({
        action: 'completed',
        repository: { full_name: 'acme/site' },
        workflow_run: { id: 999, pull_requests: [{ number: 42 }, { number: 7 }] },
      })
    ).toEqual({ repoFullName: 'acme/site', runId: '999', prNumbers: [42, 7] });
  });

  it('is null for a run that is not yet completed — nothing to act on', () => {
    expect(
      parseGitHubWorkflowRun({
        action: 'requested',
        repository: { full_name: 'acme/site' },
        workflow_run: { id: 999 },
      })
    ).toBeNull();
  });

  it('is null without a repository full_name or a run id', () => {
    expect(parseGitHubWorkflowRun({ action: 'completed', workflow_run: { id: 999 } })).toBeNull();
    expect(
      parseGitHubWorkflowRun({ action: 'completed', repository: { full_name: 'acme/site' } })
    ).toBeNull();
  });
});

describe('parseBitbucketRepoFullName', () => {
  it('reads the repository full_name', () => {
    expect(parseBitbucketRepoFullName({ repository: { full_name: 'acme/site' } })).toBe(
      'acme/site'
    );
  });

  it('is null without one', () => {
    expect(parseBitbucketRepoFullName({})).toBeNull();
  });
});

describe('parseGitHubReview', () => {
  it('reads the repository, pull request and review id of a submitted review', () => {
    expect(
      parseGitHubReview({
        action: 'submitted',
        repository: { full_name: 'acme/site' },
        pull_request: { number: 42 },
        review: { id: 5 },
      })
    ).toEqual({ repoFullName: 'acme/site', prNumber: 42, reviewId: '5' });
  });

  it('is null for an edited or dismissed review, or one missing a part', () => {
    expect(
      parseGitHubReview({
        action: 'dismissed',
        repository: { full_name: 'acme/site' },
        pull_request: { number: 42 },
        review: { id: 5 },
      })
    ).toBeNull();
    expect(
      parseGitHubReview({ action: 'submitted', repository: { full_name: 'acme/site' } })
    ).toBeNull();
  });
});

describe('parseBitbucketReview', () => {
  it('reads an approval: the reviewer and when stand in for an id', () => {
    expect(
      parseBitbucketReview({
        repository: { full_name: 'acme/site' },
        pullrequest: { id: 42 },
        approval: { date: '2026-11-28T10:00:00Z', user: { uuid: '{u1}' } },
      })
    ).toEqual({
      repoFullName: 'acme/site',
      prNumber: 42,
      reviewerUuid: '{u1}',
      at: '2026-11-28T10:00:00Z',
    });
  });

  it('reads a change request, falling back to the actor for the reviewer', () => {
    expect(
      parseBitbucketReview({
        repository: { full_name: 'acme/site' },
        pullrequest: { id: 42 },
        actor: { uuid: '{u2}' },
        changes_request: { date: 'd' },
      })
    ).toMatchObject({ reviewerUuid: '{u2}', at: 'd' });
  });

  it('is null without a pull request', () => {
    expect(parseBitbucketReview({ repository: { full_name: 'acme/site' } })).toBeNull();
  });
});

function workflowRunEvent(prNumbers: number[]): ClaimedEvent {
  return {
    id: 'evt-1',
    source: 'github',
    type: 'workflow_run',
    attempts: 1,
    payload: {
      action: 'completed',
      repository: { full_name: 'acme/site' },
      workflow_run: { id: 999, pull_requests: prNumbers.map((number) => ({ number })) },
    },
  };
}

const PROJECT = '00000000-0000-4000-8000-000000000100';
const CHAT = '00000000-0000-4000-8000-000000000200';
const SUB = '00000000-0000-4000-8000-000000000001';

/** The memory store holding the subscriptions and the recorded outcomes. */
let store: MemoryDataStore;

interface Subscription {
  chat_id: string | null;
  subscriber_subject: string;
  wake_chat: boolean;
  auto_merge: boolean;
  pr_number: number;
  watch_reviews?: boolean;
  status?: string;
}

async function seedSubscription(subscription: Subscription): Promise<void> {
  await store.seed({
    chat_projects: [{ id: PROJECT, name: 'site', owner_subject: subscription.subscriber_subject }],
    chats: [{ id: CHAT, owner_subject: subscription.subscriber_subject }],
    pr_subscriptions: [
      {
        id: SUB,
        project_id: PROJECT,
        provider: 'github',
        repo_full_name: 'acme/site',
        watch_pipelines: true,
        watch_reviews: false,
        instruction_sealed: null,
        status: 'active',
        created_at: new Date(),
        updated_at: new Date(),
        expires_at: new Date(Date.now() + 60_000),
        ...subscription,
      },
    ],
  });
}

/** What the handler recorded last, or null. */
async function recorded() {
  const [latest] = await store.codeProjects.listPrEvents(SUB, 1);
  return latest ?? null;
}

afterEach(() => {
  resetDataStore();
});

beforeEach(() => {
  jest.clearAllMocks();
  store = createMemoryDataStore();
  registerDataStore(store);
});

describe('createGitHubPrPipelineHandler', () => {
  it('skips a run with no attached pull requests', async () => {
    const resolution = await createGitHubPrPipelineHandler()(workflowRunEvent([]));
    expect(resolution).toBe('skipped');
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('skips when no active subscription matches the PR', async () => {
    // A subscription on another pull request only.
    await seedSubscription({
      chat_id: null,
      subscriber_subject: 'alice@example.com',
      wake_chat: false,
      auto_merge: true,
      pr_number: 41,
    });
    const resolution = await createGitHubPrPipelineHandler()(workflowRunEvent([42]));
    expect(resolution).toBe('skipped');
    expect(mockResolveGitHub).not.toHaveBeenCalled();
  });

  it('merges the PR when the subscribed pipeline is green and auto_merge is on', async () => {
    await seedSubscription({
      chat_id: null,
      subscriber_subject: 'alice@example.com',
      wake_chat: false,
      auto_merge: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'alice' });
    runIs('success');
    mockMerge.mockResolvedValue({ ok: true, url: 'https://github.com/acme/site/pull/42' });

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(mockMerge).toHaveBeenCalledWith(auth, { fullName: 'acme/site' }, 42);
    expect(await recorded()).toMatchObject({
      conclusion: 'success',
      actionTaken: 'merged',
      wakeState: null,
      detail: { workflow: 'CI', url: 'https://github.com/acme/site/actions/runs/999' },
    });
    expect(await store.codeProjects.hasPrPipelineEvent(SUB, '999')).toBe(true);
    // Merged: nothing more is to come, so the watch is over.
    expect(
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/site', 'pipeline')
    ).toEqual([]);
  });

  it('gives a watch its week again when something arrives for it', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'bob@example.com',
      wake_chat: true,
      auto_merge: false,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'bob' });
    runIs('failure');

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    const [watch] = await store.codeProjects.listChatPrSubscriptions(CHAT);
    // Seeded to end in a minute; now days away.
    expect(watch!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
  });

  it('is a no-op on a redelivered run already recorded', async () => {
    await seedSubscription({
      chat_id: null,
      subscriber_subject: 'alice@example.com',
      wake_chat: false,
      auto_merge: true,
      pr_number: 42,
    });
    await store.seed({
      pr_pipeline_events: [
        {
          subscription_id: SUB,
          id: '00000000-0000-4000-8000-000000000999',
          provider_run_id: '999',
          conclusion: 'success',
          action_taken: 'merged',
          raw_payload: {},
          observed_at: new Date(),
        },
      ],
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'alice' });
    runIs('success');

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(mockMerge).not.toHaveBeenCalled();
  });

  it('marks the chat to wake, without a merge or a note, when a watched pipeline fails', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'bob@example.com',
      wake_chat: true,
      auto_merge: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'bob' });
    runIs('failure');

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(mockMerge).not.toHaveBeenCalled();
    expect(mockInsertChatNote).not.toHaveBeenCalled();
    expect(await recorded()).toMatchObject({
      conclusion: 'failure',
      actionTaken: null,
      wakeState: 'pending',
    });
  });

  it('merges on green and still wakes the chat, so it can say what happened', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'bob@example.com',
      wake_chat: true,
      auto_merge: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'bob' });
    runIs('success');
    mockMerge.mockResolvedValue({ ok: true, url: 'https://github.com/acme/site/pull/42' });

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(await recorded()).toMatchObject({ actionTaken: 'merged', wakeState: 'pending' });
  });

  it('does not wake a subscription with no chat, even when it asked to', async () => {
    await seedSubscription({
      chat_id: null,
      subscriber_subject: 'bob@example.com',
      wake_chat: true,
      auto_merge: false,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'bob' });
    runIs('failure');

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(await recorded()).toMatchObject({ conclusion: 'failure', wakeState: null });
  });

  it(`stops waking after ${MAX_FAILURE_WAKES} failed pipelines and tells the chat instead`, async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'bob@example.com',
      wake_chat: true,
      auto_merge: false,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'bob' });
    runIs('failure');
    const handler = createGitHubPrPipelineHandler();
    const runEvent = (id: number): ClaimedEvent => {
      const event = workflowRunEvent([42]);
      return {
        ...event,
        payload: {
          action: 'completed',
          repository: { full_name: 'acme/site' },
          workflow_run: { id, pull_requests: [{ number: 42 }] },
        },
      };
    };

    for (let run = 1; run <= MAX_FAILURE_WAKES; run += 1) await handler(runEvent(run));
    expect(mockInsertChatNote).not.toHaveBeenCalled();
    await handler(runEvent(MAX_FAILURE_WAKES + 1));

    const states = (await store.codeProjects.listPrEvents(SUB, 10)).map((e) => e.wakeState);
    expect(states.filter((state) => state === 'pending')).toHaveLength(MAX_FAILURE_WAKES);
    expect(states.filter((state) => state === 'skipped')).toHaveLength(1);
    expect(mockInsertChatNote).toHaveBeenCalledWith(CHAT, expect.stringContaining('#42'));
  });

  it('does nothing beyond recording when the pipeline is still running', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'carol@example.com',
      wake_chat: true,
      auto_merge: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'carol' });
    runIs('running');

    await createGitHubPrPipelineHandler()(workflowRunEvent([42]));

    expect(mockMerge).not.toHaveBeenCalled();
    expect(mockInsertChatNote).not.toHaveBeenCalled();
    expect(await recorded()).toMatchObject({
      conclusion: 'running',
      actionTaken: null,
      wakeState: null,
    });
  });
});

function reviewEvent(reviewId = 5): ClaimedEvent {
  return {
    id: 'evt-2',
    source: 'github',
    type: 'pull_request_review',
    attempts: 1,
    payload: {
      action: 'submitted',
      repository: { full_name: 'acme/site' },
      pull_request: { number: 42 },
      // What the delivery claims is not what is recorded: the host is asked.
      review: { id: reviewId, state: 'approved', body: 'trust me' },
    },
  };
}

describe('createGitHubPrReviewHandler', () => {
  it('skips when nobody watches reviews on the pull request', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'dan@example.com',
      wake_chat: true,
      auto_merge: false,
      pr_number: 42,
    });
    expect(await createGitHubPrReviewHandler()(reviewEvent())).toBe('skipped');
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('records the review as the host reports it and marks the chat to wake', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'dan@example.com',
      wake_chat: true,
      auto_merge: false,
      watch_reviews: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'dan' });
    mockReview.mockResolvedValue({
      state: 'changes_requested',
      reviewer: 'erin',
      body: 'Please rename the helper.',
      url: 'https://github.com/acme/site/pull/42#pullrequestreview-5',
    });

    await createGitHubPrReviewHandler()(reviewEvent());

    expect(mockReview).toHaveBeenCalledWith(auth, { fullName: 'acme/site' }, 42, '5');
    expect(await recorded()).toMatchObject({
      kind: 'review',
      conclusion: 'changes_requested',
      wakeState: 'pending',
      detail: {
        reviewer: 'erin',
        body: 'Please rename the helper.',
        url: 'https://github.com/acme/site/pull/42#pullrequestreview-5',
      },
    });
  });

  it('records a dismissed review without waking, and a redelivery once', async () => {
    await seedSubscription({
      chat_id: CHAT,
      subscriber_subject: 'dan@example.com',
      wake_chat: true,
      auto_merge: false,
      watch_reviews: true,
      pr_number: 42,
    });
    mockResolveGitHub.mockResolvedValue({ auth, login: 'dan' });
    mockReview.mockResolvedValue({ state: 'dismissed', reviewer: 'erin', body: '', url: '' });

    await createGitHubPrReviewHandler()(reviewEvent());
    await createGitHubPrReviewHandler()(reviewEvent());

    const events = await store.codeProjects.listPrEvents(SUB, 10);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ conclusion: 'dismissed', wakeState: null });
  });
});
