/**
 * invariant: the store keeps and returns grants (resource_access_grants,
 * migration 092). The rules (who may grant, which roles a kind takes, what
 * an expired grant means) stay with the callers
 * (apps/web/lib/chat/access.ts).
 */

export type GrantResourceKind = 'chat' | 'space' | 'prompt_library' | 'artifact';

/** invariant: `role` is as stored, unchecked. The caller narrows it. */
export interface ResourceGrantRecord {
  id: string;
  resourceKind: string;
  resourceId: string;
  ownerSubject: string;
  granteeSubject: string;
  role: string;
  expiresAt: Date | null;
  createdAt: Date;
}

export interface ResourceGrantWithGrantee extends ResourceGrantRecord {
  granteeName: string | null;
  granteeEmail: string | null;
}

export interface ResourceGrantStore {
  /** vendor: the id must be a uuid. Postgres refuses a malformed one (22P02). */
  ownerOf(kind: GrantResourceKind, resourceId: string): Promise<string | null>;
  /** invariant: unexpired means expires_at is null or after now. */
  activeRole(kind: string, resourceId: string, granteeSubject: string): Promise<string | null>;
  /** invariant: unexpired grants only, oldest first, ties by id. */
  listForGrantee(granteeSubject: string, kind: string): Promise<ResourceGrantRecord[]>;
  /** invariant: unexpired grants only, oldest grant first, ties by id. */
  activeGrantees(kind: string, resourceId: string): Promise<string[]>;
  /**
   * invariant: the same resource and grantee again refreshes the grant's role
   * and expiry in place.
   */
  upsert(grant: {
    resourceKind: string;
    resourceId: string;
    ownerSubject: string;
    granteeSubject: string;
    role: string;
    expiresAt: Date | null;
  }): Promise<void>;
  /** invariant: expired grants included; newest first, ties by id. */
  listForOwner(
    ownerSubject: string,
    kind: string,
    resourceId: string
  ): Promise<ResourceGrantWithGrantee[]>;
  /** invariant: answers the grantee's subject, or null when none matched. */
  revoke(
    ownerSubject: string,
    kind: string,
    resourceId: string,
    grantId: string
  ): Promise<string | null>;

  removeGrantee(kind: string, resourceId: string, granteeSubject: string): Promise<number>;

  deleteForResource(kind: string, resourceId: string): Promise<number>;
  /**
   * invariant: only unexpired grants count, and a resource with none is left
   * out; by resource id ascending.
   */
  countActive(
    kind: string,
    resourceIds: string[]
  ): Promise<{ resourceId: string; count: number }[]>;

  deleteForResources(kind: string, resourceIds: readonly string[]): Promise<number>;
  /**
   * why: grants have no foreign key to what they name, so the orphans of a
   * chat, space, prompt library or artifact are dropped here.
   *
   * invariant: grants of any other kind are left alone.
   */
  pruneOrphans(): Promise<number>;
}
