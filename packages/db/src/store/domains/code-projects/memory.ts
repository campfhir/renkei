import { orderBy, page } from '../../memory/order';
import { toJson, type MemoryTables, type Row } from '../../memory/tables';
import { prEventFromRow, sizeRequestFromRow } from './postgres';
import type { CodeProjectStore, PrSubscriptionKey } from './types';

function matchesKey(row: Row<'pr_subscriptions'>, key: PrSubscriptionKey): boolean {
  return (
    row.provider === key.provider &&
    row.repo_full_name === key.repoFullName &&
    row.pr_number === key.prNumber &&
    row.subscriber_subject === key.subscriberSubject
  );
}

export function memoryCodeProjects(tables: MemoryTables): CodeProjectStore {
  const requestsOf = (subject: string) =>
    orderBy(
      tables.select('sandbox_size_requests', (r) => r.subject === subject),
      [(r) => r.created_at, 'desc'],
      [(r) => r.id]
    );

  return {
    async workspaceBranches(workspaceIds) {
      if (workspaceIds.length === 0) return [];
      const ids = new Set(workspaceIds.map((id) => id));
      return orderBy(
        tables.select(
          'sandbox_workspaces',
          (r) => ids.has(r.id) && r.status === 'ready' && r.branch !== ''
        ),
        [(r) => r.id]
      ).map((r) => ({ id: r.id, branch: r.branch }));
    },
    async usageByChat(projectId) {
      const project = projectId;
      const chats = new Set(
        tables.select('chats', (c) => c.project_id === project).map((c) => c.id)
      );
      const totals = new Map<string, { input: number; output: number }>();
      for (const turn of tables.select('chat_turns', (t) => chats.has(t.chat_id))) {
        const total = totals.get(turn.chat_id) ?? { input: 0, output: 0 };
        total.input += turn.input_tokens;
        total.output += turn.output_tokens;
        totals.set(turn.chat_id, total);
      }
      return orderBy([...totals], [([chatId]) => chatId]).map(([chatId, total]) => ({
        chatId,
        inputTokens: total.input,
        outputTokens: total.output,
      }));
    },
    async latestSizeRequest(subject) {
      const [row] = requestsOf(subject);
      return row ? sizeRequestFromRow(row) : null;
    },
    async approvedSizes(subject) {
      return tables
        .select('sandbox_size_requests', (r) => r.subject === subject && r.status === 'approved')
        .map((row) => Number(row.requested_bytes))
        .sort((a, b) => a - b);
    },
    async createSizeRequest(request) {
      // The partial unique index (subject) WHERE status = 'pending'.
      if (
        tables.first(
          'sandbox_size_requests',
          (r) => r.subject === request.subject && r.status === 'pending'
        )
      ) {
        return null;
      }
      return sizeRequestFromRow(
        tables.insert('sandbox_size_requests', {
          subject: request.subject,
          requested_by: request.requestedBy,
          requested_bytes: String(request.requestedBytes),
          reason: request.reason,
          id: globalThis.crypto.randomUUID(),
          status: 'pending',
          decided_by: null,
          decided_at: null,
          decision_note: null,
          created_at: new Date(),
        })
      );
    },
    async listSizeRequests(projectPrefix, limit) {
      const projects = tables.select('chat_projects');
      const rows = orderBy(
        tables.select('sandbox_size_requests'),
        [(r) => (r.status === 'pending' ? 0 : 1)],
        [(r) => r.created_at, 'desc'],
        [(r) => r.id]
      );
      return page(rows, limit).map((row) => ({
        ...sizeRequestFromRow(row),
        projectName: projects.find((p) => `${projectPrefix}${p.id}` === row.subject)?.name ?? null,
      }));
    },
    async decideSizeRequest(decision) {
      const id = decision.id;
      const [row] = tables.update(
        'sandbox_size_requests',
        (r) => r.id === id && r.status === 'pending',
        {
          status: decision.status,
          decided_by: decision.decidedBy,
          decided_at: new Date(),
          decision_note: decision.note,
          ...(decision.status === 'approved' && decision.approvedBytes !== undefined
            ? { requested_bytes: String(decision.approvedBytes) }
            : {}),
        }
      );
      return row ? sizeRequestFromRow(row) : null;
    },
    async providerGrantScopes(subject, provider) {
      const [row] = orderBy(
        tables.select('provider_grants', (r) => r.provider === provider && r.subject === subject),
        [(r) => r.updated_at, 'desc'],
        [(r) => r.provider_account_id]
      );
      return row
        ? { requestedScopes: row.requested_scopes, grantedScopes: row.granted_scopes }
        : null;
    },
    async noteLanguageGap(gap) {
      tables.upsert(
        'code_language_gaps',
        {
          extension: gap.extension,
          language: gap.language,
          reason: gap.reason,
          sample_path: gap.samplePath,
          id: globalThis.crypto.randomUUID(),
          open_count: 1,
          first_seen_at: new Date(),
          last_seen_at: new Date(),
        },
        ['extension', 'language', 'reason'],
        (existing) => ({
          open_count: existing.open_count + 1,
          last_seen_at: new Date(),
          sample_path: gap.samplePath,
        })
      );
    },
    async listLanguageGaps() {
      return orderBy(
        tables.select('code_language_gaps'),
        [(r) => r.open_count, 'desc'],
        [(r) => r.extension],
        [(r) => r.language],
        [(r) => r.reason]
      ).map((row) => ({
        extension: row.extension,
        language: row.language,
        reason: row.reason,
        samplePath: row.sample_path,
        openCount: row.open_count,
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
      }));
    },
    async getActivePrSubscription(key) {
      const row = tables.first(
        'pr_subscriptions',
        (r) => matchesKey(r, key) && r.status === 'active'
      );
      return row
        ? {
            id: row.id,
            projectId: row.project_id,
            chatId: row.chat_id,
            watchPipelines: row.watch_pipelines,
            watchReviews: row.watch_reviews,
            wakeChat: row.wake_chat,
            autoMerge: row.auto_merge,
            instructionSealed: row.instruction_sealed,
            status: row.status,
            expiresAt: row.expires_at,
          }
        : null;
    },
    async listPrEvents(subscriptionId, limit) {
      const id = subscriptionId;
      return orderBy(
        tables.select('pr_pipeline_events', (r) => r.subscription_id === id),
        [(r) => r.observed_at, 'desc'],
        [(r) => r.id]
      )
        .slice(0, limit)
        .map(prEventFromRow);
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
        project_id: subscription.projectId,
        expires_at: subscription.expiresAt,
        source_branch: subscription.sourceBranch,
      };
      tables.upsert(
        'pr_subscriptions',
        {
          ...settings,
          subscriber_subject: subscription.subscriberSubject,
          provider: subscription.provider,
          repo_full_name: subscription.repoFullName,
          pr_number: subscription.prNumber,
          id: globalThis.crypto.randomUUID(),
          created_at: new Date(),
          updated_at: new Date(),
        },
        ['provider', 'repo_full_name', 'pr_number', 'subscriber_subject'],
        { ...settings, updated_at: new Date() }
      );
    },
    async cancelPrSubscription(key) {
      tables.update('pr_subscriptions', (r) => matchesKey(r, key), {
        status: 'canceled',
        updated_at: new Date(),
      });
    },
    async listChatPrSubscriptions(chatId) {
      const rows = tables.select(
        'pr_subscriptions',
        (r) => r.chat_id === chatId && r.status === 'active'
      );
      return orderBy(rows, [(r) => r.pr_number], [(r) => r.id]).map((row) => ({
        id: row.id,
        provider: row.provider,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
        subscriberSubject: row.subscriber_subject,
        watchPipelines: row.watch_pipelines,
        watchReviews: row.watch_reviews,
        autoMerge: row.auto_merge,
        expiresAt: row.expires_at,
        sourceBranch: row.source_branch,
      }));
    },
    async listExpiredPrSubscriptions(now, limit) {
      const rows = tables.select(
        'pr_subscriptions',
        (r) => r.status === 'active' && r.expires_at.getTime() <= now.getTime()
      );
      return orderBy(rows, [(r) => r.expires_at], [(r) => r.id])
        .slice(0, limit)
        .map((row) => ({
          id: row.id,
          chatId: row.chat_id,
          subscriberSubject: row.subscriber_subject,
          provider: row.provider,
          repoFullName: row.repo_full_name,
          prNumber: row.pr_number,
          expiresAt: row.expires_at,
        }));
    },
    async endPrSubscription(id, ending) {
      return (
        tables.update('pr_subscriptions', (r) => r.id === id && r.status === 'active', {
          status: ending,
          updated_at: new Date(),
        }).length > 0
      );
    },
    async extendPrSubscription(id, expiresAt) {
      tables.update(
        'pr_subscriptions',
        (r) => r.id === id && r.status === 'active' && r.expires_at.getTime() < expiresAt.getTime(),
        { expires_at: expiresAt }
      );
    },
    async listWatchingSubscriptions(provider, repoFullName, watching, prNumber) {
      const rows = tables.select(
        'pr_subscriptions',
        (r) =>
          r.provider === provider &&
          r.repo_full_name === repoFullName &&
          r.status === 'active' &&
          (watching === 'review' ? r.watch_reviews : r.watch_pipelines) &&
          (prNumber === undefined || r.pr_number === prNumber)
      );
      return orderBy(rows, [(r) => r.pr_number], [(r) => r.id]).map((row) => ({
        id: row.id,
        chatId: row.chat_id,
        subscriberSubject: row.subscriber_subject,
        wakeChat: row.wake_chat,
        autoMerge: row.auto_merge,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
      }));
    },
    async hasPrPipelineEvent(subscriptionId, providerRunId) {
      const id = subscriptionId;
      return (
        tables.first(
          'pr_pipeline_events',
          (r) => r.subscription_id === id && r.provider_run_id === providerRunId
        ) !== undefined
      );
    },
    async recordPrPipelineEvent(event) {
      tables.insert('pr_pipeline_events', {
        subscription_id: event.subscriptionId,
        provider_run_id: event.providerRunId,
        conclusion: event.conclusion,
        raw_payload: toJson(event.rawPayload),
        action_taken: event.actionTaken,
        kind: event.kind ?? 'pipeline',
        detail: toJson(event.detail ?? {}),
        wake_state: event.wakeState ?? null,
        id: globalThis.crypto.randomUUID(),
        observed_at: new Date(),
      });
    },
    async countPrWakes(subscriptionId, kind, conclusion) {
      const id = subscriptionId;
      return tables.select(
        'pr_pipeline_events',
        (r) =>
          r.subscription_id === id &&
          r.kind === kind &&
          r.conclusion === conclusion &&
          (r.wake_state === 'pending' || r.wake_state === 'woken')
      ).length;
    },
    async listPendingPrWakes(limit) {
      const pending = orderBy(
        tables.select('pr_pipeline_events', (r) => r.wake_state === 'pending'),
        [(r) => r.observed_at],
        [(r) => r.id]
      );
      const out = [];
      for (const row of pending) {
        if (out.length >= limit) break;
        const subscription = tables.first('pr_subscriptions', (s) => s.id === row.subscription_id);
        if (!subscription) continue;
        out.push({
          ...prEventFromRow(row),
          subscriptionId: row.subscription_id,
          chatId: subscription.chat_id,
          subscriberSubject: subscription.subscriber_subject,
          instructionSealed: subscription.instruction_sealed,
          provider: subscription.provider,
          repoFullName: subscription.repo_full_name,
          prNumber: subscription.pr_number,
        });
      }
      return out;
    },
    async movePrWake(eventId, from, to) {
      return (
        tables.update('pr_pipeline_events', (r) => r.id === eventId && r.wake_state === from, {
          wake_state: to,
        }).length > 0
      );
    },
  };
}
