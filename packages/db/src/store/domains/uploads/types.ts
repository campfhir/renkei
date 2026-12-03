/**
 * Uploads in parts (uploads, upload_parts): a file on its way in, from
 * the start a person makes to the completion that turns it into an
 * artifact (docs/streaming-uploads-design.md). The row says where the
 * file is going and how it is cut and sealed; the parts say how much of
 * it is stored. Who may send a part or complete an upload is the route's
 * decision (apps/web/lib/uploads).
 */

export interface UploadRecord {
  id: string;
  ownerSubject: string;
  /** The artifact this becomes: its id is chosen at the start, so its key and blob are too. */
  artifactId: string;
  chatId: string | null;
  projectId: string | null;
  /** How the project's chats will use it; null without a project. */
  mode: string | null;
  /** Whose key seals it: `chat` (the chat's) or `artifact` (its own). */
  keyKind: string;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** The size of every part but the last, and how many parts there are. */
  partBytes: number;
  partCount: number;
  /** The sealed file's header, base64: every part seals under this one. */
  header: string;
  /** `open`, `completed` or `abandoned`. */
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
  projectId: string | null;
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
  /** A new upload, `open` with no parts. Rejects on a duplicate id (23505). */
  start(input: NewUploadRecord): Promise<void>;
  get(uploadId: string): Promise<UploadRecord | null>;
  /**
   * Notes that part `index` of an open upload is stored. Saying so again
   * changes nothing; false when the upload is not there or not open.
   */
  recordPart(uploadId: string, index: number): Promise<boolean>;
  /** The parts stored so far, ascending. */
  parts(uploadId: string): Promise<number[]>;
  /**
   * Turns an open upload `completed`, finished now, and forgets its
   * parts. One caller wins: null when it is not there or no longer open.
   */
  complete(uploadId: string): Promise<UploadRecord | null>;
  /**
   * Turns an open upload `abandoned` and forgets its parts; null when it
   * is not there or no longer open.
   */
  abandon(uploadId: string): Promise<UploadRecord | null>;
  /**
   * Open uploads past their expiry (by the database's clock), the one
   * that expired first first (ties by id), up to `limit`.
   */
  listExpired(limit: number): Promise<UploadRecord[]>;
  /**
   * The bytes a person's open uploads have declared: room held for files
   * that are not theirs yet. Completed and abandoned uploads hold none.
   */
  reservedBytes(ownerSubject: string): Promise<number>;
}
