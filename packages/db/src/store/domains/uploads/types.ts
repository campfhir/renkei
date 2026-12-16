/**
 * invariant: an upload (uploads, upload_parts) is a file on its way in, from
 * the start a person makes to the completion that turns it into an artifact
 * (docs/streaming-uploads-design.md). The row says where the file is going and
 * how it is cut and sealed; the parts say how much of it is stored.
 *
 * security: who may send a part or complete an upload is the route's decision
 * (apps/web/lib/uploads).
 */

export interface UploadRecord {
  id: string;
  ownerSubject: string;
  /**
   * invariant: the artifact this becomes. Its id is chosen at the start, so its
   * key and blob are too.
   */
  artifactId: string;
  chatId: string | null;
  spaceId: string | null;
  /** invariant: how the space's chats will use it; null without a space. */
  mode: string | null;
  /** invariant: whose key seals it: `chat` (the chat's) or `artifact` (its own). */
  keyKind: string;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** invariant: the size of every part but the last, and how many parts there are. */
  partBytes: number;
  partCount: number;
  /** invariant: the sealed file's header, base64. Every part seals under this one. */
  header: string;
  /** invariant: `open`, `completed` or `abandoned`. */
  status: string;
  expiresAt: Date;
  createdAt: Date;
  completedAt: Date | null;
}

export interface NewUploadRecord {
  id: string;
  ownerSubject: string;
  artifactId: string;
  chatId: string | null;
  spaceId: string | null;
  mode: string | null;
  keyKind: string;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  partBytes: number;
  partCount: number;
  header: string;
  expiresAt: Date;
}

export interface UploadStore {
  /** invariant: starts `open` with no parts. Rejects on a duplicate id (23505). */
  start(input: NewUploadRecord): Promise<void>;
  get(uploadId: string): Promise<UploadRecord | null>;
  /**
   * invariant: only an open upload takes a part, and noting the same part again
   * changes nothing. False when the upload is not there or not open.
   */
  recordPart(uploadId: string, index: number): Promise<boolean>;
  /** invariant: ascending. */
  parts(uploadId: string): Promise<number[]>;
  /**
   * invariant: only an open upload completes, and its parts are forgotten. One
   * caller wins: null when it is not there or no longer open.
   */
  complete(uploadId: string): Promise<UploadRecord | null>;
  /**
   * invariant: only an open upload is abandoned, and its parts are forgotten;
   * null when it is not there or no longer open.
   */
  abandon(uploadId: string): Promise<UploadRecord | null>;
  /**
   * invariant: expiry is by the database's clock. The one that expired first
   * comes first (ties by id).
   */
  listExpired(limit: number): Promise<UploadRecord[]>;
  /**
   * invariant: the bytes a person's open uploads have declared: room held for
   * files that are not theirs yet. Completed and abandoned uploads hold none.
   */
  reservedBytes(ownerSubject: string): Promise<number>;
}
