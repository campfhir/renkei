export interface AuditEventRecord {
  id: string;
  actorSubject: string | null;
  action: string;
  targetKind: string | null;
  targetLabel: string | null;
  details: unknown;
  createdAt: Date;
  /** invariant: identities.display_name of the actor; null when they have no identity row. */
  actorDisplayName: string | null;
  /** invariant: identities.email of the actor; null when they have no identity row. */
  actorEmail: string | null;
}

export interface NewAuditEvent {
  id: string;
  actorSubject: string | null;
  action: string;
  targetKind: string | null;
  targetLabel: string | null;
  /** invariant: stored as jsonb; null for none. */
  details: Record<string, unknown> | null;
  /** invariant: defaults to now. */
  createdAt?: Date;
}

/**
 * invariant: the platform log (platform_audit_log) is deployment-scoped: the
 * installation's own record of operator acts, beside the tenant trail.
 */
export interface PlatformAuditEventRecord {
  id: string;
  eventType: string;
  actorId: string | null;
  resourceId: string | null;
  details: unknown;
  createdAt: Date;
}

export interface NewPlatformAuditEvent {
  id: string;
  eventType: string;
  actorId: string | null;
  resourceId: string | null;
  /** invariant: stored as jsonb; null for none. */
  details: Record<string, unknown> | null;
}

export interface AuditEventStore {
  /** vendor: a duplicate id is refused (23505). */
  record(event: NewAuditEvent): Promise<void>;
  /** invariant: newest first, ties by id descending. */
  listRecent(limit: number): Promise<AuditEventRecord[]>;
  /** vendor: a duplicate id is refused (23505). */
  recordPlatform(event: NewPlatformAuditEvent): Promise<void>;
  /** invariant: newest first, ties by id descending. */
  listPlatformFor(resourceId: string): Promise<PlatformAuditEventRecord[]>;
}
