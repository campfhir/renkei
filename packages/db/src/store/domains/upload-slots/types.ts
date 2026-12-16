/**
 * invariant: a slot (upload_slots) is the out-of-band byte path a
 * *_request_*_upload tool mints (apps/web/lib/mcp-tools/upload-slots.ts) and
 * /api/upload/[slotId] fills.
 *
 * security: only the sha256 of a slot's bearer is kept, and a record never
 * carries it back.
 */

export interface UploadSlotRecord {
  id: string;
  subject: string;
  accountId: string;
  kind: string;
  /** invariant: as stored (jsonb). */
  destination: unknown;
  filename: string;
  contentType: string | null;
  maxBytes: number;
  /**
   * invariant: `pending`, `receiving` (its file is arriving in parts),
   * `completed`, `failed` or `expired`.
   */
  status: string;
  result: string | null;
  expiresAt: Date;
  completedAt: Date | null;
  createdAt: Date;
}

export interface NewUploadSlotRecord {
  id: string;
  tokenHash: string;
  subject: string;
  accountId: string;
  kind: string;
  destination: Record<string, unknown>;
  filename: string;
  contentType: string | null;
  maxBytes: number;
  expiresAt: Date;
}

export type UploadSlotClaim = { tokenHash: string } | { subject: string };

export interface UploadSlotStore {
  /** invariant: rejects on a duplicate id or bearer hash (23505). */
  create(input: NewUploadSlotRecord): Promise<void>;
  get(slotId: string): Promise<UploadSlotRecord | null>;
  /**
   * invariant: only a pending, unexpired slot is claimed, flipping to
   * `completed` (the busy marker) in one statement. Null when it is not there,
   * not pending, expired, or the proof does not match.
   */
  claim(slotId: string, proof: UploadSlotClaim): Promise<UploadSlotRecord | null>;
  /**
   * invariant: for a file sent in parts: the slot is `receiving` until
   * `finish`, and its expiry no longer counts. Single-use like `claim`; null on
   * the same grounds.
   */
  receive(slotId: string, tokenHash: string): Promise<UploadSlotRecord | null>;
  /**
   * invariant: null unless the slot is `receiving` and this is its bearer's
   * hash, which is what each part proves.
   */
  receiving(slotId: string, tokenHash: string): Promise<UploadSlotRecord | null>;
  /**
   * why: a destination can refuse for a while (a locked file, a rate limit),
   * and its bearer may then send the file again until the same expiry.
   *
   * invariant: only a claimed (`completed`), unexpired slot is given back:
   * `pending` again with the refusal as its result. False when it had expired
   * meanwhile or is not claimed.
   */
  release(slotId: string, detail: string): Promise<boolean>;

  finish(slotId: string, outcome: { ok: boolean; detail: string }): Promise<void>;
  /** why: OnBase's staging reference rides the destination. */
  setDestination(slotId: string, destination: Record<string, unknown>): Promise<void>;
  /** invariant: expiry is by the database's clock; returns how many were marked. */
  expireStale(): Promise<number>;
  /**
   * invariant: deletes terminal slots (completed, failed, expired), and ones
   * left `receiving` by an upload nobody finished, created more than `days`
   * days ago. Oldest first (ties by id); returns how many went.
   */
  pruneSettled(days: number, limit: number): Promise<number>;
}
