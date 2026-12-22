import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, SandboxSizeRequests } from '../../../db.types';
import { isRecord } from '@renkei/guards';
import type {
  CodeSpaceStore,
  PrEventRecord,
  PrPipelineSubscriptionRecord,
  SizeRequestRecord,
} from './types';

export function sizeRequestFromRow(row: Selectable<SandboxSizeRequests>): SizeRequestRecord {
  return {
    id: row.id,
    subject: row.subject,
    requestedBy: row.requested_by,
    requestedBytes: Number(row.requested_bytes),
    reason: row.reason,
    status: row.status,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at ? new Date(row.decided_at) : null,
    decisionNote: row.decision_note,
    createdAt: new Date(row.created_at),
  };
}

/** What the pipeline-event handler reads of a subscription. */
const PIPELINE_SUBSCRIPTION_COLUMNS = [
  'id',
  'chat_id',
  'subscriber_subject',
  'wake_chat',
  'auto_merge',
  'repo_full_name',
  'pr_number',
  'watch_pipelines',
  'merge_commit',
  'merge_branch',
] as const;

function pipelineSubscriptionFromRow(
  row: Pick<Selectable<DB['pr_subscriptions']>, (typeof PIPELINE_SUBSCRIPTION_COLUMNS)[number]>
): PrPipelineSubscriptionRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    subscriberSubject: row.subscriber_subject,
    wakeChat: row.wake_chat,
    autoMerge: row.auto_merge,
    repoFullName: row.repo_full_name,
    prNumber: row.pr_number,
    watchPipelines: row.watch_pipelines,
    mergeCommit: row.merge_commit,
    mergeBranch: row.merge_branch,
  };
}

export function postgresCodeSpaces(db: () => Kysely<DB>): CodeSpaceStore {
  return {
    async workspaceBranches(workspaceIds) {
      if (workspaceIds.length === 0) return [];
      const rows = await db()
        .selectFrom('sandbox_workspaces')
        .select(['id', 'branch'])
        .where('id', 'in', workspaceIds)
        .where('status', '=', 'ready')
        .orderBy('id')
        .execute();
      return rows.filter((row) => row.branch);
    },
    async usageByChat(spaceId) {
      const rows = await db()
        .selectFrom('chat_turns')
        .innerJoin('chats', 'chats.id', 'chat_turns.chat_id')
        .select(({ fn }) => [
          'chat_turns.chat_id as chat_id',
          fn.sum<string>('chat_turns.input_tokens').as('input_tokens'),
          fn.sum<string>('chat_turns.output_tokens').as('output_tokens'),
        ])
        .where('chats.space_id', '=', spaceId)
        .groupBy('chat_turns.chat_id')
        .orderBy('chat_turns.chat_id')
        .execute();
      return rows.map((row) => ({
        chatId: row.chat_id,
        inputTokens: Number(row.input_tokens ?? 0),
        outputTokens: Number(row.output_tokens ?? 0),
      }));
    },
    async latestSizeRequest(subject) {
      const row = await db()
        .selectFrom('sandbox_size_requests')
        .selectAll()
        .where('subject', '=', subject)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(1)
        .executeTakeFirst();
      return row ? sizeRequestFromRow(row) : null;
    },
    async approvedSizes(subject) {
      const rows = await db()
        .selectFrom('sandbox_size_requests')
        .select('requested_bytes')
        .where('subject', '=', subject)
        .where('status', '=', 'approved')
        .execute();
      return rows.map((row) => Number(row.requested_bytes)).sort((a, b) => a - b);
    },
    async createSizeRequest(request) {
      const row = await db()
        .insertInto('sandbox_size_requests')
        .values({
          subject: request.subject,
          requested_by: request.requestedBy,
          requested_bytes: request.requestedBytes,
          reason: request.reason,
        })
        .onConflict((oc) => oc.columns(['subject']).where('status', '=', 'pending').doNothing())
        .returningAll()
        .executeTakeFirst();
      return row ? sizeRequestFromRow(row) : null;
    },
    async listSizeRequests(spacePrefix, limit) {
      const rows = await db()
        .selectFrom('sandbox_size_requests as r')
        .leftJoin('spaces as p', (join) =>
          join.on(sql<boolean>`r.subject = ${spacePrefix} || p.id::text`)
        )
        .selectAll('r')
        .select('p.name as space_name')
        .orderBy((eb) => eb.case().when('r.status', '=', 'pending').then(0).else(1).end())
        .orderBy('r.created_at', 'desc')
        .orderBy('r.id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({ ...sizeRequestFromRow(row), spaceName: row.space_name }));
    },
    async decideSizeRequest(decision) {
      const row = await db()
        .updateTable('sandbox_size_requests')
        .set({
          status: decision.status,
          decided_by: decision.decidedBy,
          decided_at: new Date().toISOString(),
          decision_note: decision.note,
          ...(decision.status === 'approved' && decision.approvedBytes !== undefined
            ? { requested_bytes: decision.approvedBytes }
            : {}),
        })
        .where('id', '=', decision.id)
        .where('status', '=', 'pending')
        .returningAll()
        .executeTakeFirst();
      return row ? sizeRequestFromRow(row) : null;
    },
    async providerGrantScopes(subject, provider) {
      const row = await db()
        .selectFrom('provider_grants')
        .select(['requested_scopes', 'granted_scopes'])
        .where('provider', '=', provider)
        .where('subject', '=', subject)
        .orderBy('updated_at', 'desc')
        .orderBy('provider_account_id')
        .limit(1)
        .executeTakeFirst();
      return row
        ? { requestedScopes: row.requested_scopes, grantedScopes: row.granted_scopes }
        : null;
    },
    async noteLanguageGap(gap) {
      await db()
        .insertInto('code_language_gaps')
        .values({
          extension: gap.extension,
          language: gap.language,
          reason: gap.reason,
          sample_path: gap.samplePath,
        })
        .onConflict((conflict) =>
          conflict.columns(['extension', 'language', 'reason']).doUpdateSet({
            open_count: sql`code_language_gaps.open_count + 1`,
            last_seen_at: sql`now()`,
            sample_path: gap.samplePath,
          })
        )
        .execute();
    },
    async listLanguageGaps() {
      const rows = await db()
        .selectFrom('code_language_gaps')
        .selectAll()
        .orderBy('open_count', 'desc')
        .orderBy('extension')
        .orderBy('language')
        .orderBy('reason')
        .execute();
      return rows.map((row) => ({
        extension: row.extension,
        language: row.language,
        reason: row.reason,
        samplePath: row.sample_path,
        openCount: row.open_count,
        firstSeenAt: new Date(row.first_seen_at),
        lastSeenAt: new Date(row.last_seen_at),
      }));
    },
    async getActivePrSubscription(key) {
      const row = await db()
        .selectFrom('pr_subscriptions')
        .select([
          'id',
          'space_id',
          'chat_id',
          'watch_pipelines',
          'watch_reviews',
          'wake_chat',
          'auto_merge',
          'instruction_sealed',
          'status',
          'expires_at',
          'merge_commit',
          'merge_branch',
        ])
        .where('provider', '=', key.provider)
        .where('repo_full_name', '=', key.repoFullName)
        .where('pr_number', '=', key.prNumber)
        .where('subscriber_subject', '=', key.subscriberSubject)
        .where('status', '=', 'active')
        .executeTakeFirst();
      return row
        ? {
            id: row.id,
            spaceId: row.space_id,
            chatId: row.chat_id,
            watchPipelines: row.watch_pipelines,
            watchReviews: row.watch_reviews,
            wakeChat: row.wake_chat,
            autoMerge: row.auto_merge,
            instructionSealed: row.instruction_sealed,
            status: row.status,
            expiresAt: new Date(row.expires_at),
            mergeCommit: row.merge_commit,
            mergeBranch: row.merge_branch,
          }
        : null;
    },
    async listPrEvents(subscriptionId, limit) {
      const rows = await db()
        .selectFrom('pr_pipeline_events')
        .select(['id', 'kind', 'conclusion', 'action_taken', 'wake_state', 'detail', 'observed_at'])
        .where('subscription_id', '=', subscriptionId)
        .orderBy('observed_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(prEventFromRow);
    },
    async savePrSubscription(subscription) {
      const settings = {
        chat_id: subscription.chatId,
        watch_pipelines: subscription.watchPipelines,
        watch_reviews: subscription.watchReviews,
        wake_chat: subscription.wakeChat,
        auto_merge: subscription.autoMerge,
        instruction_sealed: subscription.instructionSealed,
        status: 'active',
        expires_at: subscription.expiresAt,
        source_branch: subscription.sourceBranch,
        merge_commit: subscription.merge?.commit ?? null,
        merge_branch: subscription.merge?.branch ?? null,
      };
      await db()
        .insertInto('pr_subscriptions')
        .values({
          ...settings,
          space_id: subscription.spaceId,
          subscriber_subject: subscription.subscriberSubject,
          provider: subscription.provider,
          repo_full_name: subscription.repoFullName,
          pr_number: subscription.prNumber,
        })
        .onConflict((oc) =>
          oc
            .columns(['provider', 'repo_full_name', 'pr_number', 'subscriber_subject'])
            .doUpdateSet({
              ...settings,
              space_id: subscription.spaceId,
              updated_at: new Date(),
            })
        )
        .execute();
    },
    async cancelPrSubscription(key) {
      await db()
        .updateTable('pr_subscriptions')
        .set({ status: 'canceled', updated_at: new Date() })
        .where('provider', '=', key.provider)
        .where('repo_full_name', '=', key.repoFullName)
        .where('pr_number', '=', key.prNumber)
        .where('subscriber_subject', '=', key.subscriberSubject)
        .execute();
    },
    async listChatPrSubscriptions(chatId) {
      const rows = await db()
        .selectFrom('pr_subscriptions')
        .select([
          'id',
          'provider',
          'repo_full_name',
          'pr_number',
          'subscriber_subject',
          'watch_pipelines',
          'watch_reviews',
          'auto_merge',
          'expires_at',
          'source_branch',
          'merge_branch',
        ])
        .where('chat_id', '=', chatId)
        .where('status', '=', 'active')
        .orderBy('pr_number')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
        subscriberSubject: row.subscriber_subject,
        watchPipelines: row.watch_pipelines,
        watchReviews: row.watch_reviews,
        autoMerge: row.auto_merge,
        expiresAt: new Date(row.expires_at),
        sourceBranch: row.source_branch,
        mergeBranch: row.merge_branch,
      }));
    },
    async listExpiredPrSubscriptions(now, limit) {
      const rows = await db()
        .selectFrom('pr_subscriptions')
        .select([
          'id',
          'chat_id',
          'subscriber_subject',
          'provider',
          'repo_full_name',
          'pr_number',
          'expires_at',
        ])
        .where('status', '=', 'active')
        .where('expires_at', '<=', now)
        .orderBy('expires_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({
        id: row.id,
        chatId: row.chat_id,
        subscriberSubject: row.subscriber_subject,
        provider: row.provider,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
        expiresAt: new Date(row.expires_at),
      }));
    },
    async endPrSubscription(id, ending) {
      const result = await db()
        .updateTable('pr_subscriptions')
        .set({ status: ending, updated_at: new Date() })
        .where('id', '=', id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async extendPrSubscription(id, expiresAt) {
      await db()
        .updateTable('pr_subscriptions')
        .set({ expires_at: expiresAt })
        .where('id', '=', id)
        .where('status', '=', 'active')
        .where('expires_at', '<', expiresAt)
        .execute();
    },
    async followPrMerge(id, merge, expiresAt) {
      const result = await db()
        .updateTable('pr_subscriptions')
        .set({
          merge_commit: merge.commit,
          merge_branch: merge.branch,
          expires_at: expiresAt,
          updated_at: new Date(),
        })
        .where('id', '=', id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async setPrSubscriptionExpiry(id, expiresAt) {
      await db()
        .updateTable('pr_subscriptions')
        .set({ expires_at: expiresAt })
        .where('id', '=', id)
        .where('status', '=', 'active')
        .execute();
    },
    async listWatchingSubscriptions(provider, repoFullName, watching, prNumber) {
      let query = db()
        .selectFrom('pr_subscriptions')
        .select(PIPELINE_SUBSCRIPTION_COLUMNS)
        .where('provider', '=', provider)
        .where('repo_full_name', '=', repoFullName)
        .where('status', '=', 'active')
        .where(watching === 'review' ? 'watch_reviews' : 'watch_pipelines', '=', true);
      if (watching === 'pipeline') query = query.where('merge_commit', 'is', null);
      if (prNumber !== undefined) query = query.where('pr_number', '=', prNumber);
      const rows = await query.orderBy('pr_number').orderBy('id').execute();
      return rows.map(pipelineSubscriptionFromRow);
    },
    async listMergeWatches(provider, repoFullName, commit) {
      let query = db()
        .selectFrom('pr_subscriptions')
        .select(PIPELINE_SUBSCRIPTION_COLUMNS)
        .where('provider', '=', provider)
        .where('repo_full_name', '=', repoFullName)
        .where('status', '=', 'active')
        .where('watch_pipelines', '=', true)
        .where('merge_commit', 'is not', null);
      if (commit !== undefined) query = query.where('merge_commit', '=', commit);
      const rows = await query.orderBy('pr_number').orderBy('id').execute();
      return rows.map(pipelineSubscriptionFromRow);
    },
    async hasPrPipelineEvent(subscriptionId, providerRunId) {
      const row = await db()
        .selectFrom('pr_pipeline_events')
        .select('id')
        .where('subscription_id', '=', subscriptionId)
        .where('provider_run_id', '=', providerRunId)
        .executeTakeFirst();
      return Boolean(row);
    },
    async recordPrPipelineEvent(event) {
      await db()
        .insertInto('pr_pipeline_events')
        .values({
          subscription_id: event.subscriptionId,
          provider_run_id: event.providerRunId,
          conclusion: event.conclusion,
          raw_payload: JSON.stringify(event.rawPayload),
          action_taken: event.actionTaken,
          kind: event.kind ?? 'pipeline',
          detail: JSON.stringify(event.detail ?? {}),
          wake_state: event.wakeState ?? null,
        })
        .execute();
    },
    async countPrWakes(subscriptionId, kind, conclusion) {
      const row = await db()
        .selectFrom('pr_pipeline_events')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('subscription_id', '=', subscriptionId)
        .where('kind', '=', kind)
        .where('conclusion', '=', conclusion)
        .where('wake_state', 'in', ['pending', 'woken'])
        .executeTakeFirstOrThrow();
      return Number(row.count);
    },
    async listPendingPrWakes(limit) {
      const rows = await db()
        .selectFrom('pr_pipeline_events as e')
        .innerJoin('pr_subscriptions as s', 's.id', 'e.subscription_id')
        .select([
          'e.id',
          'e.kind',
          'e.conclusion',
          'e.action_taken',
          'e.wake_state',
          'e.detail',
          'e.observed_at',
          'e.subscription_id',
          's.chat_id',
          's.subscriber_subject',
          's.instruction_sealed',
          's.provider',
          's.repo_full_name',
          's.pr_number',
        ])
        .where('e.wake_state', '=', 'pending')
        .orderBy('e.observed_at')
        .orderBy('e.id')
        .limit(limit)
        .execute();
      return rows.map((row) => ({
        ...prEventFromRow(row),
        subscriptionId: row.subscription_id,
        chatId: row.chat_id,
        subscriberSubject: row.subscriber_subject,
        instructionSealed: row.instruction_sealed,
        provider: row.provider,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
      }));
    },
    async movePrWake(eventId, from, to) {
      const result = await db()
        .updateTable('pr_pipeline_events')
        .set({ wake_state: to })
        .where('id', '=', eventId)
        .where('wake_state', '=', from)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
  };
}

/** An event row as the chat's tools read it. */
export function prEventFromRow(row: {
  id: string;
  kind: string;
  conclusion: string;
  action_taken: string | null;
  wake_state: string | null;
  detail: unknown;
  observed_at: Date | string;
}): PrEventRecord {
  return {
    id: row.id,
    kind:
      row.kind === 'review' ||
      row.kind === 'merge_pipeline' ||
      row.kind === 'closed' ||
      row.kind === 'stopped'
        ? row.kind
        : 'pipeline',
    conclusion: row.conclusion,
    actionTaken: row.action_taken,
    wakeState:
      row.wake_state === 'pending' || row.wake_state === 'woken' || row.wake_state === 'skipped'
        ? row.wake_state
        : null,
    detail: isRecord(row.detail) ? row.detail : {},
    observedAt: new Date(row.observed_at),
  };
}
