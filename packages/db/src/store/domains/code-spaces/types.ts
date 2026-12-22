/**
 * What a code space's pages read beyond its space row: the
 * branch each checkout is on (sandbox_workspaces, kept current by the
 * sandbox worker), token spend per chat (chat_turns), requests for a
 * larger checkout (sandbox_size_requests), and the scopes a person's git
 * host connection carries (provider_grants, read-only here).
 */

export interface SizeRequestRecord {
  id: string;
  /** The worker's subject for the checkout, `code-space:<id>`. */
  subject: string;
  requestedBy: string;
  requestedBytes: number;
  reason: string;
  status: string;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
}

/** A file kind the code pane opened without a language server (code_language_gaps). */
export interface CodeLanguageGapRecord {
  extension: string;
  language: string;
  reason: string;
  samplePath: string | null;
  openCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

/** Which pull request, and whose opt-in (pr_subscriptions' unique key). */
export interface PrSubscriptionKey {
  provider: string;
  repoFullName: string;
  prNumber: number;
  subscriberSubject: string;
}

export interface PrSubscriptionRecord {
  id: string;
  spaceId: string;
  chatId: string | null;
  watchPipelines: boolean;
  watchReviews: boolean;
  wakeChat: boolean;
  autoMerge: boolean;
  /** What the person told the chat to do with an outcome, sealed under the chat's key; null when none. */
  instructionSealed: string | null;
  status: string;
  /** When the watch ends on its own if nothing more arrives. */
  expiresAt: Date;
  /** The commit the merge made, once the pull request merged and the watch followed it; null before. */
  mergeCommit: string | null;
  /** The branch that commit is on: the one the pull request went into. */
  mergeBranch: string | null;
}

/**
 * How long a subscription lasts with nothing arriving: set when a chat
 * subscribes, and counted again from each thing that arrives. Long on
 * purpose — a pipeline can run for hours and a review can take days.
 */
export const PR_WATCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long a watch that followed its pull request's merge waits for the
 * merge's pipeline: from the merge for one to start, and from one ending
 * for another to follow it (a deploy after a build). Short on purpose — a
 * branch with no pipeline starts none, and the watch is then over.
 */
export const PR_MERGE_WATCH_WINDOW_MS = 60 * 60 * 1000;

/** Where a merge landed: the commit it made and the branch that commit is on. */
export interface PrMerge {
  commit: string;
  branch: string;
}

/** How a subscription ended on its own: its pull request merged or closed, or the window ran out. */
export type PrSubscriptionEnding = 'resolved' | 'expired';

/** An active subscription as the chat it wakes shows it. */
export interface ChatPrSubscriptionRecord {
  id: string;
  provider: string;
  repoFullName: string;
  prNumber: number;
  subscriberSubject: string;
  watchPipelines: boolean;
  watchReviews: boolean;
  autoMerge: boolean;
  expiresAt: Date;
  /** The pull request's source branch; null on a watch from before it was kept. */
  sourceBranch: string | null;
  /** The branch the pull request merged into, once the watch followed the merge; null before. */
  mergeBranch: string | null;
}

/** An active subscription past its window, with what ending it needs. */
export interface ExpiredPrSubscriptionRecord {
  id: string;
  chatId: string | null;
  subscriberSubject: string;
  provider: string;
  repoFullName: string;
  prNumber: number;
  expiresAt: Date;
}

/**
 * How many failed pipelines on one pull request wake the chat subscribed
 * to it; past that it gets a note instead (the worker records, the web
 * app wakes — both read this).
 */
export const PR_MAX_FAILURE_WAKES = 3;

/** What a pull request's pipeline or reviews can bring. */
export type PrEventKind = 'pipeline' | 'review';

/**
 * What a subscription's record holds: what arrived; 'merge_pipeline' —
 * the pipeline the merge started on the branch it went into; 'closed' —
 * the pull request merged or declined on its host; or 'stopped' — the
 * person ending the watch themselves, recorded so the chat is told.
 */
export type PrRecordKind = PrEventKind | 'merge_pipeline' | 'closed' | 'stopped';

/** Whether an event is to wake its chat, and how that went. */
export type PrWakeState = 'pending' | 'woken' | 'skipped';

/** One thing that arrived for a subscription, as the chat's tools read it back. */
export interface PrEventRecord {
  id: string;
  kind: PrRecordKind;
  conclusion: string;
  actionTaken: string | null;
  wakeState: PrWakeState | null;
  /** What a person reads about it (a review's reviewer, state and words; a run's link). */
  detail: Record<string, unknown>;
  observedAt: Date;
}

/** An event waiting to wake its chat, with what the wake needs to say. */
export interface PendingPrWakeRecord extends PrEventRecord {
  subscriptionId: string;
  chatId: string | null;
  subscriberSubject: string;
  instructionSealed: string | null;
  provider: string;
  repoFullName: string;
  prNumber: number;
}

export interface CodeSpaceStore {
  /** The branch of each ready checkout among these ids (others, and empty branches, left out), by id. */
  workspaceBranches(workspaceIds: string[]): Promise<{ id: string; branch: string }[]>;
  /** Token totals per chat of one space, across every turn, by chat id. */
  usageByChat(
    spaceId: string
  ): Promise<{ chatId: string; inputTokens: number; outputTokens: number }[]>;
  /** The newest request for one checkout subject (ties by id), whatever its state. */
  latestSizeRequest(subject: string): Promise<SizeRequestRecord | null>;
  /** The sizes, in bytes, of every approved request for one checkout subject, smallest first. */
  approvedSizes(subject: string): Promise<number[]>;
  /** File a pending request; null when one is already pending for the subject. */
  createSizeRequest(request: {
    subject: string;
    requestedBy: string;
    requestedBytes: number;
    reason: string;
  }): Promise<SizeRequestRecord | null>;
  /**
   * The org's requests, pending first then newest (ties by id), at most
   * `limit`, each with the name of the space its subject names
   * (`spacePrefix` + space id), or null when that space is gone.
   */
  listSizeRequests(
    spacePrefix: string,
    limit: number
  ): Promise<(SizeRequestRecord & { spaceName: string | null })[]>;
  /** Decide a pending request (approving may change the bytes); null when it is not pending. */
  decideSizeRequest(decision: {
    id: string;
    status: 'approved' | 'denied';
    decidedBy: string;
    note: string | null;
    approvedBytes?: number;
  }): Promise<SizeRequestRecord | null>;
  /**
   * The scopes on a person's connection to one host — the most recently
   * updated, when there are several (ties by account id) — or null.
   */
  providerGrantScopes(
    subject: string,
    provider: string
  ): Promise<{ requestedScopes: string[]; grantedScopes: string[] | null } | null>;
  /** Count one more opening of a file kind with no language server (first one inserts). */
  noteLanguageGap(gap: {
    extension: string;
    language: string;
    reason: string;
    samplePath: string;
  }): Promise<void>;
  /** Every gap, most opened first (ties by extension, language, reason). */
  listLanguageGaps(): Promise<CodeLanguageGapRecord[]>;
  /** The subscriber's active subscription to one pull request, or null. */
  getActivePrSubscription(key: PrSubscriptionKey): Promise<PrSubscriptionRecord | null>;
  /** A subscription's newest events first (ties by id), at most `limit`. */
  listPrEvents(subscriptionId: string, limit: number): Promise<PrEventRecord[]>;
  /** Subscribe (or re-subscribe, replacing the settings and the chat) as active. */
  savePrSubscription(
    subscription: PrSubscriptionKey & {
      spaceId: string;
      chatId: string | null;
      watchPipelines: boolean;
      watchReviews: boolean;
      wakeChat: boolean;
      autoMerge: boolean;
      instructionSealed: string | null;
      expiresAt: Date;
      sourceBranch: string | null;
      /** A pull request already merged: the watch starts on the merge's pipeline. Absent: it is open. */
      merge?: PrMerge;
    }
  ): Promise<void>;
  /** Cancel the subscriber's subscription to one pull request, if any. */
  cancelPrSubscription(key: PrSubscriptionKey): Promise<void>;
  /** The active subscriptions that wake one chat, by pull request then id. */
  listChatPrSubscriptions(chatId: string): Promise<ChatPrSubscriptionRecord[]>;
  /** The active subscriptions whose window ended at or before `now`, soonest first (ties by id), at most `limit`. */
  listExpiredPrSubscriptions(now: Date, limit: number): Promise<ExpiredPrSubscriptionRecord[]>;
  /** End an active subscription; false when it was no longer active (another process ended it first). */
  endPrSubscription(id: string, ending: PrSubscriptionEnding): Promise<boolean>;
  /** Push an active subscription's end out to `expiresAt`; one already ending later is left alone. */
  extendPrSubscription(id: string, expiresAt: Date): Promise<void>;
  /**
   * The pull request merged: an active subscription now watches the
   * merge's pipeline, and ends at `expiresAt` (sooner than it would have,
   * as a rule). False when it was no longer active.
   */
  followPrMerge(id: string, merge: PrMerge, expiresAt: Date): Promise<boolean>;
  /** Set when an active subscription ends on its own, sooner or later than it would have. */
  setPrSubscriptionExpiry(id: string, expiresAt: Date): Promise<void>;
  /**
   * The active subscriptions on a repository watching its pipelines or its
   * reviews — one pull request's when `prNumber` is given — by pull
   * request then id. One that followed its merge no longer watches the
   * pull request's pipeline (listMergeWatches), and still hears reviews.
   */
  listWatchingSubscriptions(
    provider: string,
    repoFullName: string,
    watching: PrEventKind,
    prNumber?: number
  ): Promise<PrPipelineSubscriptionRecord[]>;
  /**
   * The active subscriptions on a repository that followed a merge and
   * watch its pipeline — that one commit's when `commit` is given — by
   * pull request then id.
   */
  listMergeWatches(
    provider: string,
    repoFullName: string,
    commit?: string
  ): Promise<PrPipelineSubscriptionRecord[]>;
  /** Whether this provider run (or review) was already recorded for the subscription (a redelivery). */
  hasPrPipelineEvent(subscriptionId: string, providerRunId: string): Promise<boolean>;
  /** Record one event observed for a subscription, observed now. */
  recordPrPipelineEvent(event: PrPipelineEventInput): Promise<void>;
  /** How many of a subscription's events of this kind and conclusion woke, or are to wake, its chat. */
  countPrWakes(subscriptionId: string, kind: PrEventKind, conclusion: string): Promise<number>;
  /** Events waiting to wake their chat, oldest first (ties by id), at most `limit`. */
  listPendingPrWakes(limit: number): Promise<PendingPrWakeRecord[]>;
  /**
   * Move an event's wake from one state to another; false when it was not
   * in `from` (another process claimed it first).
   */
  movePrWake(eventId: string, from: PrWakeState, to: PrWakeState): Promise<boolean>;
}

/** A subscription as the pipeline-event handler acts on it. */
export interface PrPipelineSubscriptionRecord {
  id: string;
  chatId: string | null;
  subscriberSubject: string;
  wakeChat: boolean;
  autoMerge: boolean;
  repoFullName: string;
  prNumber: number;
  watchPipelines: boolean;
  /** Set once the watch followed its pull request's merge. */
  mergeCommit: string | null;
  mergeBranch: string | null;
}

export interface PrPipelineEventInput {
  subscriptionId: string;
  providerRunId: string;
  conclusion: string;
  /** The webhook payload as received; stored as JSON. */
  rawPayload: unknown;
  actionTaken: string | null;
  /** Absent: 'pipeline'. */
  kind?: PrRecordKind;
  /** Absent: none. */
  detail?: Record<string, unknown>;
  /** Absent: the chat is not woken. */
  wakeState?: PrWakeState | null;
}
