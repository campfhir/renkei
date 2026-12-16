/**
 * invariant: a row (webhook_subscriptions) is a webhook Renkei created at a
 * provider for one connected account: a Graph change-notification subscription
 * and the clientState its deliveries must carry back. The sync workers keep
 * these rows; the web app reads them to admit deliveries and drops them on
 * disconnect.
 */
export interface WebhookSubscriptionRecord {
  id: string;
  provider: string;
  accountId: string;
  resource: string;
  /** invariant: the provider's id for the subscription; null until it has been created there. */
  subscriptionId: string | null;
  clientState: string;
}

export interface WebhookSubscriptionStore {
  /** invariant: ordered by resource, then id. */
  listForAccount(provider: string, accountId: string): Promise<WebhookSubscriptionRecord[]>;

  deleteForAccount(provider: string, accountId: string): Promise<number>;
  /**
   * invariant: at most one row per (provider, account, resource); true when it
   * was inserted. The new row is not yet created at the provider.
   */
  insertIfMissing(row: WebhookSubscriptionNew): Promise<boolean>;
  /** invariant: ordered by resource, then id. */
  listSyncStates(provider: string, accountId: string): Promise<WebhookSubscriptionSyncRecord[]>;

  findSyncStateBySubscriptionId(
    provider: string,
    accountId: string,
    subscriptionId: string
  ): Promise<WebhookSubscriptionSyncRecord | null>;
  /** invariant: a null id or expiry clears it; absent fields stay. `updated_at` is touched. */
  setProviderSubscription(id: string, patch: WebhookSubscriptionProviderPatch): Promise<void>;
  /**
   * invariant: the same patch, on every row of `provider` carrying
   * `subscriptionId`; returns how many changed.
   */
  setProviderSubscriptionBySubscriptionId(
    provider: string,
    subscriptionId: string,
    patch: WebhookSubscriptionProviderPatch
  ): Promise<number>;
  /**
   * invariant: with the cursor dropped, the next round opens a fresh series;
   * the status becomes 'syncing'.
   */
  restartDelta(id: string): Promise<void>;
  /** invariant: `changed` is this run's count and is added to the running total; synced now. */
  recordDeltaRound(
    id: string,
    round: { cursor: string | null; changed: number; syncStatus: string }
  ): Promise<void>;
  /** invariant: ordered by account, then resource, then id. */
  listForProvider(provider: string): Promise<WebhookSubscriptionRecord[]>;

  delete(id: string): Promise<number>;
  /**
   * invariant: stale is a row not updated since `updatedBefore`: notifications
   * have gone quiet. Ordered by resource, then id.
   */
  listStale(
    provider: string,
    accountId: string,
    updatedBefore: Date
  ): Promise<WebhookSubscriptionStaleRecord[]>;
}

export interface WebhookSubscriptionNew {
  id: string;
  provider: string;
  accountId: string;
  resource: string;
  clientState: string;
}

export interface WebhookSubscriptionSyncRecord {
  id: string;
  resource: string;
  subscriptionId: string | null;
  clientState: string;
  expiresAt: Date | null;
  /**
   * invariant: a deltaLink, or the nextLink of a round the page cap cut short;
   * null opens a new series.
   */
  deltaLink: string | null;
  syncStatus: string;
  lastSyncedAt: Date | null;
  lastRunItems: number;
  totalItems: number;
}

export interface WebhookSubscriptionProviderPatch {
  subscriptionId?: string | null;
  expiresAt?: Date | null;
}

export interface WebhookSubscriptionStaleRecord {
  id: string;
  resource: string;
  subscriptionId: string | null;
  clientState: string;
  expiresAt: Date | null;
  deltaLink: string | null;
}
