export interface NotificationRecord {
  id: string;
  subject: string;
  kind: string;
  category: string | null;
  connector: string | null;
  tool: string | null;
  entity: string | null;
  headline: string;
  refUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  meta: unknown;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationPushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type NotificationTarget = { ids: string[] } | { all: true };

export interface NotificationStore {
  /**
   * invariant: newest first (ties by id). `since` and `before` are
   * exclusive bounds on `createdAt`.
   */
  list(
    subject: string,
    options: { limit: number; since?: Date; before?: Date; unreadOnly?: boolean }
  ): Promise<NotificationRecord[]>;
  countUnread(subject: string): Promise<number>;
  /**
   * invariant: only rows not already in the asked state are touched and
   * counted. Ids that are not this person's change nothing.
   */
  mark(subject: string, target: NotificationTarget, options: { unread: boolean }): Promise<number>;
  /** invariant: ids that are not this person's delete nothing. */
  delete(subject: string, target: NotificationTarget): Promise<number>;
  /**
   * invariant: `createdAt` defaults to now, `readAt` to unread. `refId`
   * keys a row to what it is about (a chat permission ask's tool call) so
   * `markReadByRef` can find it again; `stepId` names the run step that
   * acted.
   */
  insert(
    notification: Omit<NotificationRecord, 'createdAt' | 'readAt'> & {
      createdAt?: Date;
      readAt?: Date | null;
      refId?: string | null;
      stepId?: string | null;
    }
  ): Promise<void>;
  /** invariant: only this person's unread rows of `kind` keyed to `refId` change. */
  markReadByRef(subject: string, kind: string, refId: string): Promise<number>;
  /** invariant: null also when the notification is someone else's. */
  find(subject: string, id: string): Promise<NotificationRecord | null>;

  /**
   * invariant: idempotent on the endpoint. A repeat re-points it at
   * `subject` and its keys rather than adding a row.
   */
  savePushSubscription(
    subject: string,
    subscription: NotificationPushSubscriptionRecord
  ): Promise<void>;
  /** invariant: an endpoint of someone else's is left alone (0 went). */
  deletePushSubscription(subject: string, endpoint: string): Promise<number>;
  /** why: the push service said the subscription is gone, so it goes whoever holds it. */
  deletePushSubscriptionByEndpoint(endpoint: string): Promise<number>;
  /** invariant: oldest first (ties by endpoint). */
  listPushSubscriptions(subject: string): Promise<NotificationPushSubscriptionRecord[]>;

  /**
   * invariant: a ping says `subject` is watching `chatId`'s turn stream as
   * of `at`. One chat_presence row per (subject, chat), moved forward on
   * repeat.
   */
  pingChatPresence(subject: string, chatId: string, at: Date): Promise<void>;
  /** invariant: `since` is exclusive. */
  wasWatchingChat(subject: string, chatId: string, since: Date): Promise<boolean>;

  deleteChatPresenceBefore(before: Date): Promise<number>;

  /** invariant: read state is left alone when a run's growing tally changes the headline. */
  setHeadline(id: string, headline: string): Promise<void>;
  /**
   * invariant: retention reaches anyone's notifications, read or not. At
   * most `limit` go, oldest first (ties by id).
   */
  pruneBefore(before: Date, limit: number): Promise<number>;
}
