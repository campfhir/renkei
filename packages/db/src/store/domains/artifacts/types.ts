/**
 * invariant: an artifact is a file a person uploads or a chat produces
 * (migrations 163, 164, 167). Its extracted text comes back only through
 * `getText`, sealed as stored.
 *
 * security: who may see a row is apps/web/lib/chat/artifact-access.ts's
 * decision, not made here.
 */

export interface ArtifactRecord {
  id: string;
  ownerSubject: string;
  chatId: string | null;
  messageId: string | null;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  extractStatus: string;
  origin: string;
  keyKind: string;
  keyRef: string | null;
  summary: string | null;
  keywords: string[];
  digestStatus: string;
  ocrStartedAt: Date | null;
  ocrFinishedAt: Date | null;
  ocrPages: number | null;
  ocrMillis: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SpaceArtifactRecord extends ArtifactRecord {
  referenceId: string;
  mode: string;
  addedBy: string;
}

export type LibraryShowFilter = 'all' | 'uploaded' | 'generated' | 'shared';

export interface LibraryFilter {
  viewerSubject: string;
  sharedIds: string[];
  show: LibraryShowFilter;
  spaceId: string | null;
  /**
   * vendor: the search as typed, matched against the digest with Postgres's
   * websearch_to_tsquery('english').
   *
   * invariant: empty when `terms` is empty.
   */
  query: string;
  /** invariant: each word is required in the filename (case-insensitive substring). */
  terms: string[];
}

/** invariant: what is left out takes the column default. */
export interface NewArtifactRecord {
  id: string;
  ownerSubject: string;
  chatId: string | null;
  messageId: string | null;
  origin: string;
  keyKind: string;
  keyRef: string | null;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** invariant: sealed as the caller sealed it. */
  extractedText: string | null;
  extractStatus: string;
  digestStatus: string;
}

/**
 * invariant: absent fields stay. Every write stamps updated_at, with
 * `updatedAt` when given, else now.
 */
export interface ArtifactPatch {
  keyKind?: string;
  keyRef?: string | null;
  /** invariant: sealed as the caller sealed it. */
  extractedText?: string | null;
  extractStatus?: string;
  digestStatus?: string;
  ocrStartedAt?: Date | null;
  ocrFinishedAt?: Date | null;
  ocrMillis?: number | null;
  ocrPages?: number | null;
  updatedAt?: Date;
}

export interface ArtifactWithTextRecord extends ArtifactRecord {
  extractedText: string | null;
}

export interface ArtifactChatSelection {
  ownerSubject: string;
  chatId: string;
  artifactIds: string[];
}

export interface ArtifactStore {
  get(artifactId: string): Promise<ArtifactRecord | null>;
  /** invariant: unknown ids are left out; oldest first (ties by id). */
  getMany(artifactIds: string[]): Promise<ArtifactRecord[]>;
  /** invariant: oldest first (ties by id). `origin` narrows to uploads or model files. */
  listByChat(chatId: string, options?: { origin?: string }): Promise<ArtifactRecord[]>;
  /**
   * invariant: found by id, or else by filename: the newest of that name (ties
   * by id). Null when there is none.
   */
  findInChat(input: {
    chatId: string;
    ownerSubject: string;
    id: string | null;
    filename: string | null;
  }): Promise<ArtifactRecord | null>;
  /** invariant: sealed as stored; null when there is no text, or no such artifact. */
  getText(artifactId: string): Promise<string | null>;
  /** invariant: 0 for one without extracted text; by id ascending. */
  textLengths(artifactIds: string[]): Promise<{ id: string; chars: number }[]>;
  /**
   * invariant: only artifacts the space holds in `always` mode, `exceptId`
   * left out, by artifact id.
   */
  alwaysTextLengths(
    spaceId: string,
    exceptId: string | null
  ): Promise<{ id: string; chars: number }[]>;
  /** invariant: in the order they were attached (ties by reference id). */
  listForSpace(spaceId: string): Promise<SpaceArtifactRecord[]>;
  getForSpace(spaceId: string, artifactId: string): Promise<SpaceArtifactRecord | null>;
  /** invariant: in the order it was attached (ties by reference id). */
  listReferences(
    artifactId: string
  ): Promise<{ referenceId: string; spaceId: string; mode: string; addedBy: string }[]>;
  /** invariant: only the ones held anywhere get an entry, by artifact id. */
  referenceCounts(artifactIds: string[]): Promise<{ artifactId: string; count: number }[]>;
  /** invariant: in the order attached (ties by reference id). */
  spacesUsing(
    artifactIds: string[]
  ): Promise<{ artifactId: string; mode: string; spaceId: string; name: string; kind: string }[]>;
  /** invariant: newest first (ties by id). */
  listOwned(ownerSubject: string): Promise<ArtifactRecord[]>;
  /** invariant: the latest finished OCR runs org-wide, newest finish first (ties by id). */
  ocrSamples(limit: number): Promise<{ sizeBytes: number; millis: number }[]>;

  libraryCount(filter: LibraryFilter): Promise<number>;
  /** invariant: the viewer's own first, then shared; each newest first, ties by id. */
  libraryRows(
    filter: LibraryFilter,
    page: { limit: number; offset: number }
  ): Promise<ArtifactRecord[]>;
  /**
   * invariant: counts the admitted rows that sort before `focusId`: owned rows
   * newer than it when it is owned; every owned row and newer shared ones when
   * it is shared. Null when the filter does not admit it.
   */
  libraryPosition(filter: LibraryFilter, focusId: string): Promise<number | null>;

  ownedTotals(ownerSubject: string): Promise<{ count: number; bytes: number }>;

  countExisting(artifactIds: string[]): Promise<number>;

  /** invariant: only rows that still need OCR (`needs_ocr`), oldest first (ties by id). */
  listNeedingOcr(selection: ArtifactChatSelection): Promise<ArtifactRecord[]>;
  /**
   * invariant: only rows not yet sent with a message, with their sealed text,
   * oldest first (ties by id).
   */
  listUnsent(selection: ArtifactChatSelection): Promise<ArtifactWithTextRecord[]>;

  /** vendor: a duplicate id rejects with 23505. */
  create(input: NewArtifactRecord): Promise<ArtifactRecord>;
  /** invariant: false when there is no such row. */
  update(artifactId: string, patch: ArtifactPatch): Promise<boolean>;
  /** invariant: only the owner renames; false when it is not theirs or not there. */
  rename(input: { artifactId: string; ownerSubject: string; filename: string }): Promise<boolean>;
  /** invariant: its references cascade; false when there was none. */
  delete(artifactId: string): Promise<boolean>;
  /**
   * invariant: one transaction. The owner changes, the new owner's own share
   * goes (owners need none), and every other share is re-owned by them.
   */
  transferOwnership(artifactId: string, newOwnerSubject: string): Promise<void>;
  /**
   * invariant: one transaction. The target takes the source's content (bytes'
   * key, name, type, size, sealed text, extract and digest status), its own
   * digest (summary, keywords, search terms) is cleared, and the source row is
   * deleted. False, with nothing changed, when either row is missing.
   */
  adoptContent(targetId: string, sourceId: string): Promise<boolean>;
  /**
   * invariant: a digest is stored as `done`; null marks it `failed`. The
   * search terms the library matches weight keywords over the summary.
   */
  storeDigest(
    artifactId: string,
    digest: { summary: string; keywords: string[] } | null
  ): Promise<void>;
  /**
   * invariant: the target takes the given summary and keywords and the
   * source's search terms, as `done`.
   */
  copyDigest(input: {
    targetId: string;
    sourceId: string;
    summary: string;
    keywords: string[];
  }): Promise<void>;
  /**
   * invariant: `pending` becomes `running`, and so does a `running` last
   * updated before `staleBefore`. False when not claimed.
   */
  claimDigest(artifactId: string, staleBefore: Date): Promise<boolean>;
  /**
   * invariant: not claimed while a run started at or after `staleBefore` is
   * still in flight. False when not claimed.
   */
  claimOcr(artifactId: string, now: Date, staleBefore: Date): Promise<boolean>;

  /**
   * invariant: for an artifact already attached, only the mode is set and the
   * row kept. Returns the reference's id.
   */
  addReference(input: {
    artifactId: string;
    spaceId: string;
    mode: string;
    addedBy: string;
  }): Promise<string>;
  /** invariant: false when the space does not hold the artifact. */
  setReferenceMode(input: { artifactId: string; spaceId: string; mode: string }): Promise<boolean>;
  /** invariant: false when the space did not hold it. */
  removeReference(input: { artifactId: string; spaceId: string }): Promise<boolean>;
  /** invariant: by id; an empty list reads none. */
  listBlobsInChats(chatIds: readonly string[]): Promise<ArtifactBlobRecord[]>;
  /**
   * invariant: an artifact must outlive its chat when a space holds it, a
   * person is shared it, or someone other than the chat's owner owns it. By
   * id; an empty list reads none.
   */
  listKeptInChats(chatIds: readonly string[]): Promise<ArtifactKeptRecord[]>;
  /** invariant: clears `chat_id` only, leaving everything else; returns how many. */
  detachFromChats(artifactIds: readonly string[]): Promise<number>;
}

export interface ArtifactKeptRecord {
  id: string;
  chatId: string;
  ownerSubject: string;
  keyKind: string;
}

export interface ArtifactBlobRecord {
  id: string;
  chatId: string | null;
  blobKey: string;
}
