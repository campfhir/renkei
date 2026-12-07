import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import { ANN, BOB, CHAT, PROJECT, at, chatWorld, uid } from '../chats/fixtures';

const PREFIX = 'code-project:';
const SUBJECT = `${PREFIX}${PROJECT.annCode}`;

function workspace(id: string, status: string, branch: string) {
  return {
    id,
    subject: SUBJECT,
    provider: 'github',
    repo_full_name: 'acme/beta',
    branch,
    status,
    storage_key: `k/${id}`,
    expires_at: at(100),
  };
}

function request(n: number, subject: string, minute: number, status = 'pending') {
  return {
    id: uid(1200 + n),
    subject,
    requested_by: ANN,
    requested_bytes: String(n * 1_000_000_000),
    reason: `r${n}`,
    status,
    created_at: at(minute),
    ...(status === 'pending' ? {} : { decided_by: BOB, decided_at: at(minute + 1) }),
  };
}

function grant(account: string, minute: number, granted: string[] | null) {
  return {
    provider: 'github',
    provider_account_id: account,
    subject: ANN,
    client_id: 'c',
    display_name: account,
    encrypted_access_token: 'x',
    encrypted_refresh_token: 'y',
    expires_at: at(100),
    requested_scopes: ['repo'],
    granted_scopes: granted,
    updated_at: at(minute),
  };
}

const fixture = {
  ...chatWorld(),
  sandbox_workspaces: [
    workspace(uid(901), 'ready', 'main'),
    workspace(uid(902), 'ready', 'renkei/abc'),
    workspace(uid(903), 'cloning', 'main'),
    workspace(uid(904), 'ready', ''),
  ],
  chat_turns: [
    {
      chat_id: CHAT.annCode,
      status: 'complete',
      input_tokens: 10,
      output_tokens: 3,
      started_at: at(1),
    },
    {
      chat_id: CHAT.annCode,
      status: 'complete',
      input_tokens: 5,
      output_tokens: 4,
      started_at: at(2),
    },
    {
      chat_id: CHAT.annA,
      status: 'complete',
      input_tokens: 99,
      output_tokens: 99,
      started_at: at(2),
    },
  ],
  sandbox_size_requests: [
    request(1, SUBJECT, 1, 'denied'),
    request(2, SUBJECT, 3, 'approved'),
    request(3, `${PREFIX}${uid(999)}`, 2),
    request(4, `${PREFIX}${PROJECT.annChat}`, 4, 'denied'),
  ],
  provider_grants: [grant('acct-b', 5, ['repo']), grant('acct-a', 5, null), grant('acct-c', 1, [])],
};

const omitNow = <T extends { decidedAt: Date | null } | null>(row: T) =>
  row && { ...row, decidedAt: row.decidedAt ? 'set' : null };

const PR = { ann: uid(1201), bob: uid(1202), annOld: uid(1203) };
const prKey = {
  provider: 'github',
  repoFullName: 'acme/beta',
  prNumber: 7,
  subscriberSubject: ANN,
};
const subscription = (id: string, extra: Record<string, unknown>) => ({
  id,
  project_id: PROJECT.annCode,
  provider: 'github',
  repo_full_name: 'acme/beta',
  pr_number: 7,
  subscriber_subject: ANN,
  created_at: at(1),
  updated_at: at(1),
  expires_at: at(20),
  source_branch: null,
  ...extra,
});
const prFixture = {
  ...chatWorld(),
  pr_subscriptions: [
    subscription(PR.ann, {
      chat_id: CHAT.annCode,
      wake_chat: true,
      watch_reviews: true,
      instruction_sealed: 'sealed-ann',
    }),
    subscription(PR.bob, { subscriber_subject: BOB, auto_merge: true }),
    subscription(PR.annOld, { pr_number: 8, status: 'canceled', watch_pipelines: false }),
  ],
  pr_pipeline_events: [
    {
      id: uid(1302),
      subscription_id: PR.ann,
      provider_run_id: 'r2',
      conclusion: 'failure',
      observed_at: at(5),
    },
    {
      id: uid(1301),
      subscription_id: PR.ann,
      provider_run_id: 'r1',
      conclusion: 'success',
      action_taken: 'merged',
      observed_at: at(5),
    },
    {
      id: uid(1303),
      subscription_id: PR.ann,
      provider_run_id: 'r0',
      conclusion: 'failure',
      observed_at: at(4),
    },
  ],
};

const wakeEvent = (id: string, extra: Record<string, unknown>) => ({
  id,
  subscription_id: PR.ann,
  provider_run_id: `run-${id.slice(-4)}`,
  conclusion: 'failure',
  observed_at: at(6),
  ...extra,
});
const prWakeFixture = {
  ...prFixture,
  pr_pipeline_events: [
    wakeEvent(uid(1311), { wake_state: 'pending', observed_at: at(7) }),
    wakeEvent(uid(1312), { wake_state: 'woken' }),
    wakeEvent(uid(1313), { wake_state: 'skipped' }),
    wakeEvent(uid(1314), { wake_state: null }),
    wakeEvent(uid(1315), {
      kind: 'review',
      conclusion: 'changes_requested',
      detail: { reviewer: 'carol' },
      wake_state: 'pending',
    }),
    wakeEvent(uid(1316), { conclusion: 'success', wake_state: 'pending', observed_at: at(6) }),
    wakeEvent(uid(1317), { subscription_id: PR.bob, wake_state: 'pending', observed_at: at(8) }),
    wakeEvent(uid(1318), {
      subscription_id: PR.bob,
      kind: 'stopped',
      conclusion: 'stopped',
      wake_state: 'pending',
      observed_at: at(9),
    }),
    wakeEvent(uid(1319), {
      kind: 'closed',
      conclusion: 'merged',
      detail: { by: 'carol' },
      wake_state: 'pending',
      observed_at: at(10),
    }),
  ],
};

export const codeProjectScenarios: Scenario<DataStore>[] = [
  {
    method: 'codeProjects.workspaceBranches',
    name: 'ready checkouts with a branch only',
    fixture,
    run: async (store) => [
      await store.codeProjects.workspaceBranches([uid(904), uid(903), uid(902), uid(901), uid(1)]),
      await store.codeProjects.workspaceBranches([]),
    ],
  },
  {
    method: 'codeProjects.usageByChat',
    name: "summed per chat of the project's",
    fixture,
    run: async (store) => [
      await store.codeProjects.usageByChat(PROJECT.annCode),
      await store.codeProjects.usageByChat(PROJECT.annChat),
      await store.codeProjects.usageByChat(PROJECT.bobChat),
    ],
  },
  {
    method: 'codeProjects.latestSizeRequest',
    name: 'newest whatever its state',
    fixture,
    run: async (store) => [
      await store.codeProjects.latestSizeRequest(SUBJECT),
      await store.codeProjects.latestSizeRequest('none'),
    ],
  },
  {
    method: 'codeProjects.approvedSizes',
    name: 'approved only, smallest first, one subject',
    fixture: {
      ...fixture,
      sandbox_size_requests: [
        request(7, `${PREFIX}${uid(77)}`, 1, 'approved'),
        request(3, `${PREFIX}${uid(77)}`, 2, 'approved'),
        request(9, `${PREFIX}${uid(77)}`, 3, 'denied'),
        request(5, `${PREFIX}${uid(78)}`, 4, 'approved'),
      ],
    },
    run: async (store) => [
      await store.codeProjects.approvedSizes(`${PREFIX}${uid(77)}`),
      await store.codeProjects.approvedSizes('none'),
    ],
  },
  {
    method: 'codeProjects.createSizeRequest',
    name: 'one pending per subject',
    fixture,
    run: async (store) => {
      const input = { subject: SUBJECT, requestedBy: BOB, requestedBytes: 5e9, reason: 'big' };
      const first = await store.codeProjects.createSizeRequest(input);
      const second = await store.codeProjects.createSizeRequest(input);
      const elsewhere = await store.codeProjects.createSizeRequest({
        ...input,
        subject: `${PREFIX}${uid(999)}`,
      });
      const shape = (row: typeof first) =>
        row && [row.subject, row.requestedBy, row.requestedBytes, row.reason, row.status];
      return [shape(first), second, shape(elsewhere)];
    },
  },
  {
    method: 'codeProjects.listSizeRequests',
    name: 'pending first, newest, with project names',
    fixture,
    run: async (store) => [
      await store.codeProjects.listSizeRequests(PREFIX, 10),
      (await store.codeProjects.listSizeRequests(PREFIX, 2)).map((r) => r.id),
    ],
  },
  {
    method: 'codeProjects.decideSizeRequest',
    name: 'pending only; approving may change bytes',
    fixture,
    run: async (store) => [
      omitNow(
        await store.codeProjects.decideSizeRequest({
          id: uid(1203),
          status: 'approved',
          decidedBy: BOB,
          note: 'ok',
          approvedBytes: 7e9,
        })
      ),
      await store.codeProjects.decideSizeRequest({
        id: uid(1203),
        status: 'denied',
        decidedBy: BOB,
        note: null,
      }),
      await store.codeProjects.decideSizeRequest({
        id: uid(1201),
        status: 'approved',
        decidedBy: BOB,
        note: null,
      }),
    ],
  },
  {
    method: 'codeProjects.providerGrantScopes',
    name: 'newest connection, ties by account',
    fixture,
    run: async (store) => [
      await store.codeProjects.providerGrantScopes(ANN, 'github'),
      await store.codeProjects.providerGrantScopes(ANN, 'atlassian-bitbucket'),
      await store.codeProjects.providerGrantScopes(BOB, 'github'),
    ],
  },
  {
    method: 'codeProjects.noteLanguageGap',
    name: 'first opening inserts, later ones count up and move the sample',
    fixture,
    run: async (store) => {
      const gap = { extension: '.zig', language: 'zig', reason: 'no_server' };
      await store.codeProjects.noteLanguageGap({ ...gap, samplePath: 'a.zig' });
      await store.codeProjects.noteLanguageGap({ ...gap, samplePath: 'b/c.zig' });
      await store.codeProjects.noteLanguageGap({
        ...gap,
        reason: 'not_installed',
        samplePath: 'd.zig',
      });
      return (await store.codeProjects.listLanguageGaps()).map((row) => ({
        ...row,
        firstSeenAt: undefined,
        lastSeenAt: row.lastSeenAt.getTime() >= row.firstSeenAt.getTime(),
      }));
    },
  },
  {
    method: 'codeProjects.listLanguageGaps',
    name: 'most opened first, ties by extension, language, reason',
    fixture: {
      code_language_gaps: [
        {
          extension: '.b',
          language: 'b',
          reason: 'no_server',
          open_count: 2,
          first_seen_at: at(1),
          last_seen_at: at(2),
        },
        {
          extension: '.a',
          language: 'z',
          reason: 'no_server',
          open_count: 2,
          first_seen_at: at(1),
          last_seen_at: at(3),
        },
        {
          extension: '.a',
          language: 'a',
          reason: 'not_installed',
          open_count: 2,
          sample_path: 'x.a',
          first_seen_at: at(1),
          last_seen_at: at(4),
        },
        {
          extension: '.c',
          language: 'c',
          reason: 'no_server',
          open_count: 9,
          first_seen_at: at(1),
          last_seen_at: at(5),
        },
      ],
    },
    run: async (store) => [await store.codeProjects.listLanguageGaps()],
  },
  {
    method: 'codeProjects.getActivePrSubscription',
    name: "the subscriber's own active row only",
    fixture: prFixture,
    run: async (store) => [
      await store.codeProjects.getActivePrSubscription(prKey),
      await store.codeProjects.getActivePrSubscription({ ...prKey, subscriberSubject: BOB }),
      await store.codeProjects.getActivePrSubscription({ ...prKey, prNumber: 8 }),
      await store.codeProjects.getActivePrSubscription({ ...prKey, repoFullName: 'acme/other' }),
    ],
  },
  {
    method: 'codeProjects.listPrEvents',
    name: 'newest first, ties by id, at most the limit',
    fixture: prFixture,
    run: async (store) => [
      await store.codeProjects.listPrEvents(PR.ann, 10),
      await store.codeProjects.listPrEvents(PR.ann, 1),
      await store.codeProjects.listPrEvents(PR.bob, 10),
      await store.codeProjects.listPrEvents(uid(999), 10),
    ],
  },
  {
    method: 'codeProjects.savePrSubscription',
    name: 'insert, then replace and reactivate',
    fixture: prFixture,
    run: async (store) => {
      const settings = {
        projectId: PROJECT.annCode,
        chatId: CHAT.annCode,
        watchPipelines: true,
        watchReviews: true,
        wakeChat: true,
        autoMerge: false,
        instructionSealed: 'sealed-merge-on-green',
        expiresAt: at(30),
        sourceBranch: 'fix/login',
      };
      await store.codeProjects.savePrSubscription({ ...prKey, prNumber: 9, ...settings });
      await store.codeProjects.savePrSubscription({
        ...prKey,
        prNumber: 8,
        ...settings,
        chatId: null,
        watchReviews: false,
        wakeChat: false,
        autoMerge: true,
        instructionSealed: null,
        expiresAt: at(40),
      });
      const strip = (row: { id: string } | null) => row && { ...row, id: undefined };
      return [
        strip(await store.codeProjects.getActivePrSubscription({ ...prKey, prNumber: 9 })),
        await store.codeProjects.getActivePrSubscription({ ...prKey, prNumber: 8 }),
      ];
    },
  },
  {
    method: 'codeProjects.cancelPrSubscription',
    name: "the subscriber's own only",
    fixture: prFixture,
    run: async (store) => {
      await store.codeProjects.cancelPrSubscription(prKey);
      await store.codeProjects.cancelPrSubscription({ ...prKey, prNumber: 404 });
      return [
        await store.codeProjects.getActivePrSubscription(prKey),
        await store.codeProjects.getActivePrSubscription({ ...prKey, subscriberSubject: BOB }),
      ];
    },
  },
  {
    method: 'codeProjects.listChatPrSubscriptions',
    name: "one chat's active watches, by pull request then id",
    fixture: {
      ...prFixture,
      pr_subscriptions: [
        ...prFixture.pr_subscriptions,
        subscription(uid(1208), {
          chat_id: CHAT.annCode,
          pr_number: 3,
          auto_merge: true,
          source_branch: 'fix/login',
        }),
        subscription(uid(1209), { chat_id: CHAT.annCode, pr_number: 5, status: 'expired' }),
      ],
    },
    run: async (store) => [
      await store.codeProjects.listChatPrSubscriptions(CHAT.annCode),
      await store.codeProjects.listChatPrSubscriptions(uid(999)),
    ],
  },
  {
    method: 'codeProjects.listExpiredPrSubscriptions',
    name: 'active and past the window, soonest first, at most the limit',
    fixture: {
      ...prFixture,
      pr_subscriptions: [
        ...prFixture.pr_subscriptions,
        subscription(uid(1210), { pr_number: 3, expires_at: at(6) }),
        subscription(uid(1211), { pr_number: 4, expires_at: at(5), chat_id: CHAT.annCode }),
        subscription(uid(1212), { pr_number: 5, expires_at: at(5), status: 'canceled' }),
        subscription(uid(1213), { pr_number: 6, expires_at: at(6) }),
      ],
    },
    run: async (store) => [
      await store.codeProjects.listExpiredPrSubscriptions(at(6), 10),
      await store.codeProjects.listExpiredPrSubscriptions(at(6), 2),
      await store.codeProjects.listExpiredPrSubscriptions(at(4), 10),
    ],
  },
  {
    method: 'codeProjects.endPrSubscription',
    name: 'an active one ends once; the loser of a race is told so',
    fixture: prFixture,
    run: async (store) => [
      await store.codeProjects.endPrSubscription(PR.ann, 'expired'),
      await store.codeProjects.endPrSubscription(PR.ann, 'resolved'),
      await store.codeProjects.endPrSubscription(PR.annOld, 'resolved'),
      await store.codeProjects.endPrSubscription(uid(999), 'expired'),
      await store.codeProjects.getActivePrSubscription(prKey),
      await store.codeProjects.getActivePrSubscription({ ...prKey, subscriberSubject: BOB }),
    ],
  },
  {
    method: 'codeProjects.extendPrSubscription',
    name: 'pushes the end out, never back, and only while active',
    fixture: prFixture,
    run: async (store) => {
      await store.codeProjects.extendPrSubscription(PR.ann, at(25));
      await store.codeProjects.extendPrSubscription(PR.bob, at(10));
      await store.codeProjects.extendPrSubscription(PR.annOld, at(25));
      await store.codeProjects.savePrSubscription({
        ...prKey,
        prNumber: 8,
        projectId: PROJECT.annCode,
        chatId: null,
        watchPipelines: true,
        watchReviews: false,
        wakeChat: false,
        autoMerge: false,
        instructionSealed: null,
        expiresAt: at(20),
        sourceBranch: null,
      });
      return [
        (await store.codeProjects.getActivePrSubscription(prKey))?.expiresAt,
        (await store.codeProjects.getActivePrSubscription({ ...prKey, subscriberSubject: BOB }))
          ?.expiresAt,
        (await store.codeProjects.getActivePrSubscription({ ...prKey, prNumber: 8 }))?.expiresAt,
      ];
    },
  },
  {
    method: 'codeProjects.listWatchingSubscriptions',
    name: 'active watchers of pipelines or of reviews, one pull request when named',
    fixture: {
      ...prFixture,
      pr_subscriptions: [
        ...prFixture.pr_subscriptions,
        subscription(uid(1204), { pr_number: 3, subscriber_subject: BOB, watch_reviews: true }),
        subscription(uid(1205), {
          pr_number: 7,
          subscriber_subject: 'carol',
          watch_pipelines: false,
          watch_reviews: true,
        }),
        subscription(uid(1206), { repo_full_name: 'acme/gamma', subscriber_subject: 'dan' }),
        subscription(uid(1207), { provider: 'atlassian-bitbucket', subscriber_subject: 'erin' }),
      ],
    },
    run: async (store) => [
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/beta', 'pipeline'),
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/beta', 'pipeline', 7),
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/beta', 'pipeline', 8),
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/beta', 'review'),
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/beta', 'review', 7),
      await store.codeProjects.listWatchingSubscriptions(
        'atlassian-bitbucket',
        'acme/beta',
        'pipeline'
      ),
      await store.codeProjects.listWatchingSubscriptions('github', 'acme/none', 'pipeline'),
    ],
  },
  {
    method: 'codeProjects.hasPrPipelineEvent',
    name: "that subscription's run only",
    fixture: prFixture,
    run: async (store) => [
      await store.codeProjects.hasPrPipelineEvent(PR.ann, 'r1'),
      await store.codeProjects.hasPrPipelineEvent(PR.ann, 'r9'),
      await store.codeProjects.hasPrPipelineEvent(PR.bob, 'r1'),
      await store.codeProjects.hasPrPipelineEvent(uid(999), 'r1'),
    ],
  },
  {
    method: 'codeProjects.recordPrPipelineEvent',
    name: 'recorded for that subscription; readable as seen and as its latest',
    fixture: prFixture,
    run: async (store) => {
      await store.codeProjects.recordPrPipelineEvent({
        subscriptionId: PR.bob,
        providerRunId: 'run-77',
        conclusion: 'pending',
        rawPayload: { workflow_run: { id: 77 } },
        actionTaken: null,
      });
      await store.codeProjects.recordPrPipelineEvent({
        subscriptionId: PR.bob,
        providerRunId: 'review-5',
        conclusion: 'changes_requested',
        rawPayload: { review: { id: 5 } },
        actionTaken: null,
        kind: 'review',
        detail: { reviewer: 'carol', body: 'Rename it.' },
        wakeState: 'pending',
      });
      const events = await store.codeProjects.listPrEvents(PR.bob, 10);
      return {
        seen: await store.codeProjects.hasPrPipelineEvent(PR.bob, 'run-77'),
        elsewhere: await store.codeProjects.hasPrPipelineEvent(PR.ann, 'run-77'),
        events: events
          .map(({ kind, conclusion, actionTaken, wakeState, detail }) => ({
            kind,
            conclusion,
            actionTaken,
            wakeState,
            detail,
          }))
          .sort((a, b) => a.kind.localeCompare(b.kind)),
      };
    },
  },
  {
    method: 'codeProjects.countPrWakes',
    name: 'pending and woken ones of that kind and conclusion',
    fixture: prWakeFixture,
    run: async (store) => [
      await store.codeProjects.countPrWakes(PR.ann, 'pipeline', 'failure'),
      await store.codeProjects.countPrWakes(PR.ann, 'pipeline', 'success'),
      await store.codeProjects.countPrWakes(PR.ann, 'review', 'failure'),
      await store.codeProjects.countPrWakes(PR.bob, 'pipeline', 'failure'),
    ],
  },
  {
    method: 'codeProjects.listPendingPrWakes',
    name: 'pending ones oldest first with their subscription, at most the limit',
    fixture: prWakeFixture,
    run: async (store) => [
      await store.codeProjects.listPendingPrWakes(10),
      await store.codeProjects.listPendingPrWakes(1),
    ],
  },
  {
    method: 'codeProjects.movePrWake',
    name: 'only from the state named; the loser of a race is told so',
    fixture: prWakeFixture,
    run: async (store) => [
      await store.codeProjects.movePrWake(uid(1311), 'pending', 'woken'),
      await store.codeProjects.movePrWake(uid(1311), 'pending', 'woken'),
      await store.codeProjects.movePrWake(uid(1312), 'woken', 'skipped'),
      await store.codeProjects.movePrWake(uid(999), 'pending', 'woken'),
      (await store.codeProjects.listPendingPrWakes(10)).map((wake) => wake.id),
    ],
  },
];
