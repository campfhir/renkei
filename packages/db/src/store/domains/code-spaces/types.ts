/**
 * invariant: the branch each checkout is on (sandbox_workspaces) is kept
 * current by the sandbox worker, and a person's git host connection
 * (provider_grants) is read-only here.
 */

export interface SizeRequestRecord {
  id: string;
  /** invariant: the worker's subject for the checkout, `code-space:<id>`. */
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

/** invariant: a gap is a file kind the code pane opened without a language server. */
export interface CodeLanguageGapRecord {
  extension: string;
  language: string;
  reason: string;
  samplePath: string | null;
  openCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

/** invariant: pr_subscriptions' unique key. */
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
  /**
   * security: what the person told the chat to do with an outcome, sealed
   * under the chat's key; null when none.
   */
  instructionSealed: string | null;
  status: string;
  /** invariant: when the watch ends on its own if nothing more arrives. */
  expiresAt: Date;
}

/**
 * invariant: how long a subscription lasts with nothing arriving: set when a
 * chat subscribes, and counted again from each thing that arrives.
 *
 * why: long on purpose. A pipeline can run for hours and a review can take
 * days.
 */
export const PR_WATCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** invariant: 'resolved' is its pull request merged or closed; 'expired' is the window ran out. */
export type PrSubscriptionEnding = 'resolved' | 'expired';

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
  /** invariant: null on a watch from before the source branch was kept. */
  sourceBranch: string | null;
}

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
 * invariant: past this many failed pipelines on one pull request, the chat
 * subscribed to it gets a note instead of a wake. The worker records and the
 * web app wakes; both read this.
 */
export const PR_MAX_FAILURE_WAKES = 3;

export type PrEventKind = 'pipeline' | 'review';

/**
 * invariant: 'closed' is the pull request merged or declined on its host;
 * 'stopped' is the person ending the watch themselves, recorded so the chat
 * is told.
 */
export type PrRecordKind = PrEventKind | 'closed' | 'stopped';

export type PrWakeState = 'pending' | 'woken' | 'skipped';

export interface PrEventRecord {
  id: string;
  kind: PrRecordKind;
  conclusion: string;
  actionTaken: string | null;
  wakeState: PrWakeState | null;
  /**
   * invariant: what a person reads about it (a review's reviewer, state and
   * words; a run's link).
   */
  detail: Record<string, unknown>;
  observedAt: Date;
}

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
  /**
   * invariant: only ready checkouts with a branch; others, and empty
   * branches, are left out. By id.
   */
  workspaceBranches(workspaceIds: string[]): Promise<{ id: string; branch: string }[]>;
  /** invariant: totals across every turn, by chat id. */
  usageByChat(
    spaceId: string
  ): Promise<{ chatId: string; inputTokens: number; outputTokens: number }[]>;
  /** invariant: the newest (ties by id), whatever its state. */
  latestSizeRequest(subject: string): Promise<SizeRequestRecord | null>;
  /** invariant: in bytes, smallest first. */
  approvedSizes(subject: string): Promise<number[]>;
  /** invariant: null when a request is already pending for the subject. */
  createSizeRequest(request: {
    subject: string;
    requestedBy: string;
    requestedBytes: number;
    reason: string;
  }): Promise<SizeRequestRecord | null>;
  /**
   * invariant: pending first then newest (ties by id), at most `limit`. Each
   * carries the name of the space its subject names (`spacePrefix` + space
   * id), or null when that space is gone.
   */
  listSizeRequests(
    spacePrefix: string,
    limit: number
  ): Promise<(SizeRequestRecord & { spaceName: string | null })[]>;
  /** invariant: approving may change the bytes; null when the request is not pending. */
  decideSizeRequest(decision: {
    id: string;
    status: 'approved' | 'denied';
    decidedBy: string;
    note: string | null;
    approvedBytes?: number;
  }): Promise<SizeRequestRecord | null>;
  /**
   * invariant: the most recently updated connection when there are several
   * (ties by account id), or null.
   */
  providerGrantScopes(
    subject: string,
    provider: string
  ): Promise<{ requestedScopes: string[]; grantedScopes: string[] | null } | null>;
  /** invariant: the first opening inserts the row; each later one counts one more. */
  noteLanguageGap(gap: {
    extension: string;
    language: string;
    reason: string;
    samplePath: string;
  }): Promise<void>;
  /** invariant: most opened first (ties by extension, language, reason). */
  listLanguageGaps(): Promise<CodeLanguageGapRecord[]>;

  getActivePrSubscription(key: PrSubscriptionKey): Promise<PrSubscriptionRecord | null>;
  /** invariant: newest first (ties by id), at most `limit`. */
  listPrEvents(subscriptionId: string, limit: number): Promise<PrEventRecord[]>;
  /**
   * invariant: re-subscribing replaces the settings and the chat, and the
   * subscription is active again.
   */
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
    }
  ): Promise<void>;

  cancelPrSubscription(key: PrSubscriptionKey): Promise<void>;
  /** invariant: by pull request then id. */
  listChatPrSubscriptions(chatId: string): Promise<ChatPrSubscriptionRecord[]>;
  /**
   * invariant: those whose window ended at or before `now`, soonest first
   * (ties by id), at most `limit`.
   */
  listExpiredPrSubscriptions(now: Date, limit: number): Promise<ExpiredPrSubscriptionRecord[]>;
  /** invariant: false when it was no longer active (another process ended it first). */
  endPrSubscription(id: string, ending: PrSubscriptionEnding): Promise<boolean>;
  /** invariant: only pushes the end out; a subscription already ending later is left alone. */
  extendPrSubscription(id: string, expiresAt: Date): Promise<void>;
  /**
   * invariant: only active subscriptions; one pull request's when `prNumber`
   * is given. By pull request then id.
   */
  listWatchingSubscriptions(
    provider: string,
    repoFullName: string,
    watching: PrEventKind,
    prNumber?: number
  ): Promise<PrPipelineSubscriptionRecord[]>;
  /**
   * invariant: true means a redelivery: this provider run (or review) was
   * already recorded for the subscription.
   */
  hasPrPipelineEvent(subscriptionId: string, providerRunId: string): Promise<boolean>;
  /** invariant: stamped as observed now. */
  recordPrPipelineEvent(event: PrPipelineEventInput): Promise<void>;
  /** invariant: counts the events that woke, or are to wake, its chat. */
  countPrWakes(subscriptionId: string, kind: PrEventKind, conclusion: string): Promise<number>;
  /** invariant: oldest first (ties by id), at most `limit`. */
  listPendingPrWakes(limit: number): Promise<PendingPrWakeRecord[]>;
  /** invariant: false when the event was not in `from` (another process claimed it first). */
  movePrWake(eventId: string, from: PrWakeState, to: PrWakeState): Promise<boolean>;
}

export interface PrPipelineSubscriptionRecord {
  id: string;
  chatId: string | null;
  subscriberSubject: string;
  wakeChat: boolean;
  autoMerge: boolean;
  repoFullName: string;
  prNumber: number;
}

export interface PrPipelineEventInput {
  subscriptionId: string;
  providerRunId: string;
  conclusion: string;
  /** invariant: the webhook payload as received; stored as JSON. */
  rawPayload: unknown;
  actionTaken: string | null;
  /** invariant: absent means 'pipeline'. */
  kind?: PrRecordKind;
  /** invariant: absent means none. */
  detail?: Record<string, unknown>;
  /** invariant: absent means the chat is not woken. */
  wakeState?: PrWakeState | null;
}
