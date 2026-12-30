/**
 * Artifacts — the files people upload and their chats produce — and the
 * spaces that hold them (artifact_references), as the chat and the
 * library read them (migrations 163, 164, 167). The extracted text comes
 * back only through `getText`, sealed as stored; who may see a row is
 * apps/web/lib/chat/artifact-access.ts's decision.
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

/** An artifact as one space holds it. */
export interface SpaceArtifactRecord extends ArtifactRecord {
  referenceId: string;
  mode: string;
  addedBy: string;
}

export type LibraryShowFilter = 'all' | 'uploaded' | 'generated' | 'shared';

/**
 * Which rows of a person's library a page shows: theirs and the ones
 * shared with them (`sharedIds`), narrowed by kind, space and words.
 */
export interface LibraryFilter {
  viewerSubject: string;
  sharedIds: string[];
  show: LibraryShowFilter;
  spaceId: string | null;
  /**
   * The search as typed, matched against the digest with Postgres's
   * websearch_to_tsquery('english'); empty when `terms` is empty.
   */
  query: string;
  /** The words of the search, each required in the filename (case-insensitive substring). */
  terms: string[];
}

/** Where a file was copied from (migration 266), and what of it was last saved back there. */
export interface ArtifactSourceRecord {
  artifactId: string;
  /** `sharepoint` or `onedrive`. */
  connector: string;
  driveId: string;
  itemId: string;
  /** The address a person opens the original at. */
  webUrl: string;
  /** The organization's account that read it; null for the person's own connection. */
  organizationAccountId: string | null;
  /** The original's content tag when this file last matched it; null when it gave none. */
  contentTag: string | null;
  /** The version here last written over the original; null until one is. */
  savedVersion: number | null;
  savedAt: Date | null;
}

export type NewArtifactSource = Omit<ArtifactSourceRecord, 'savedVersion' | 'savedAt'>;

/** One state a file has been in (migration 264); the highest number is the file as it is now. */
export interface ArtifactVersionRecord {
  id: string;
  artifactId: string;
  version: number;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** The person it was made as, whoever made it. */
  authorSubject: string;
  /** `person`, or `model` for a change the model made for them. */
  authorKind: string;
  /** What kind of change it was, never quoting the file. */
  summary: string;
  createdAt: Date;
}

/** A state to record: where its bytes are, what they are, who made it and when. */
/** A comment on a file, pinned to one of its parts or to the file as a whole. */
export interface ArtifactCommentRecord {
  id: string;
  artifactId: string;
  /** The part's id in the file's outline; null for the file as a whole. */
  partId: string | null;
  /** What the part was called when the comment was made. */
  anchor: string;
  authorSubject: string;
  /** Sealed under the artifact's key. */
  body: string;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface NewArtifactComment {
  artifactId: string;
  partId: string | null;
  anchor: string;
  authorSubject: string;
  body: string;
}

export interface NewArtifactVersion {
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  authorSubject: string;
  authorKind: string;
  summary: string;
  createdAt: Date;
}

/** A new artifact row; what is left out takes the column default. */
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
  /** Sealed as the caller sealed it. */
  extractedText: string | null;
  extractStatus: string;
  digestStatus: string;
}

/**
 * Fields a write may change on one artifact; absent ones stay. Every
 * write stamps updated_at, with `updatedAt` when given, else now.
 */
export interface ArtifactPatch {
  keyKind?: string;
  keyRef?: string | null;
  /** Sealed as the caller sealed it. */
  extractedText?: string | null;
  extractStatus?: string;
  digestStatus?: string;
  ocrStartedAt?: Date | null;
  ocrFinishedAt?: Date | null;
  ocrMillis?: number | null;
  ocrPages?: number | null;
  updatedAt?: Date;
}

/** An artifact with its sealed text, as a prompt inlines it. */
export interface ArtifactWithTextRecord extends ArtifactRecord {
  extractedText: string | null;
}

/** Which of a person's files in one chat a call is about. */
export interface ArtifactChatSelection {
  ownerSubject: string;
  chatId: string;
  artifactIds: string[];
}

export interface ArtifactStore {
  get(artifactId: string): Promise<ArtifactRecord | null>;
  /** These artifacts (unknown ids left out), oldest first (ties by id). */
  getMany(artifactIds: string[]): Promise<ArtifactRecord[]>;
  /** The files of one chat, oldest first (ties by id); `origin` narrows to uploads or model files. */
  listByChat(chatId: string, options?: { origin?: string }): Promise<ArtifactRecord[]>;
  /**
   * One of the owner's files in a chat, by id or else by filename (the
   * newest of that name, ties by id), or null.
   */
  findInChat(input: {
    chatId: string;
    ownerSubject: string;
    id: string | null;
    filename: string | null;
  }): Promise<ArtifactRecord | null>;
  /** The sealed extracted text, or null when there is none (or no such artifact). */
  getText(artifactId: string): Promise<string | null>;
  /** The length of each one's extracted text (0 without), by id ascending. */
  textLengths(artifactIds: string[]): Promise<{ id: string; chars: number }[]>;
  /**
   * The text length of each artifact the space holds in `always` mode,
   * `exceptId` left out, by artifact id.
   */
  alwaysTextLengths(
    spaceId: string,
    exceptId: string | null
  ): Promise<{ id: string; chars: number }[]>;
  /** The artifacts one space holds, in the order they were attached (ties by reference id). */
  listForSpace(spaceId: string): Promise<SpaceArtifactRecord[]>;
  getForSpace(spaceId: string, artifactId: string): Promise<SpaceArtifactRecord | null>;
  /** The spaces holding one artifact, in the order it was attached (ties by reference id). */
  listReferences(
    artifactId: string
  ): Promise<{ referenceId: string; spaceId: string; mode: string; addedBy: string }[]>;
  /** How many spaces hold each of these, for the ones held anywhere, by artifact id. */
  referenceCounts(artifactIds: string[]): Promise<{ artifactId: string; count: number }[]>;
  /**
   * Every space holding each of these artifacts, with the space's
   * name and kind, in the order attached (ties by reference id).
   */
  spacesUsing(
    artifactIds: string[]
  ): Promise<{ artifactId: string; mode: string; spaceId: string; name: string; kind: string }[]>;
  /** The states a file has been in, newest first; none for a file that never changed. */
  /** A file's comments, oldest first. */
  listComments(artifactId: string): Promise<ArtifactCommentRecord[]>;
  addComment(input: NewArtifactComment): Promise<ArtifactCommentRecord>;
  /** Settles a comment (`resolvedAt` a time) or opens it again (null); false when the file has none such. */
  resolveComment(input: {
    artifactId: string;
    id: string;
    resolvedAt: Date | null;
  }): Promise<boolean>;
  /** Removes a comment; with `authorSubject`, only that person's own. */
  deleteComment(input: {
    artifactId: string;
    id: string;
    authorSubject?: string;
  }): Promise<boolean>;
  /**
   * Follows parts an edit renamed: comments on the part `from` are now on
   * `to`, or on the file as a whole when `to` is null (the part is gone).
   * All at once, so a swap of two ids lands right.
   */
  remapComments(artifactId: string, moved: Readonly<Record<string, string | null>>): Promise<void>;
  /** Says where a file was copied from; a file has one source, and saying it again replaces it. */
  setSource(source: NewArtifactSource): Promise<void>;
  getSource(artifactId: string): Promise<ArtifactSourceRecord | null>;
  /** The sources of these files, in no order; a file copied from nowhere has none. */
  listSources(artifactIds: readonly string[]): Promise<ArtifactSourceRecord[]>;
  /**
   * Notes that `version` of the file and its original were made the same at
   * `now` (one written over the other), the original then at `contentTag`.
   */
  markSourceSaved(
    artifactId: string,
    version: number,
    now: Date,
    contentTag: string | null
  ): Promise<void>;
  /**
   * Forgets a file's versions, leaving it as it is now and reading as
   * version 1 again: for a file whose history is kept where it was copied
   * from. Answers the blob keys nothing names any more, for the caller to
   * delete.
   */
  dropVersions(artifactId: string): Promise<string[]>;
  /**
   * Steps a file back to `toVersion`, for an undo: the versions after it
   * are forgotten, and that version is now told by `blobKey`, the bytes
   * the file has been given back. The keys nothing names any more, sorted;
   * null, changing nothing, when the file has no such version.
   */
  rewindVersions(artifactId: string, toVersion: number, blobKey: string): Promise<string[] | null>;
  listVersions(artifactId: string): Promise<ArtifactVersionRecord[]>;
  getVersion(artifactId: string, version: number): Promise<ArtifactVersionRecord | null>;
  /**
   * Records a change: `next` takes the number after the file's highest,
   * and a file with no versions yet first gets `previous` as version 1.
   * One transaction, one change to a file at a time; null when there is
   * no such artifact.
   */
  recordVersion(input: {
    artifactId: string;
    previous: NewArtifactVersion;
    next: NewArtifactVersion;
  }): Promise<ArtifactVersionRecord | null>;
  /** A person's own files, newest first (ties by id). */
  listOwned(ownerSubject: string): Promise<ArtifactRecord[]>;
  /**
   * Files whose entry in the knowledge index (provider `artifact`, ref the
   * file's id) is missing or was written from another name, owner or
   * digest than the file has now, oldest change first (ties by id).
   */
  listIndexPending(limit: number): Promise<ArtifactIndexRecord[]>;
  /** The ids, ascending, of index entries (provider `artifact`) whose file no longer exists. */
  listIndexOrphans(limit: number): Promise<string[]>;
  /** Timings of the latest finished OCR runs org-wide (newest finish first, ties by id). */
  ocrSamples(limit: number): Promise<{ sizeBytes: number; millis: number }[]>;
  /** How many rows the filter admits. */
  libraryCount(filter: LibraryFilter): Promise<number>;
  /**
   * One page of the rows the filter admits: the viewer's own first, then
   * shared; each newest first, ties by id.
   */
  libraryRows(
    filter: LibraryFilter,
    page: { limit: number; offset: number }
  ): Promise<ArtifactRecord[]>;
  /**
   * How many admitted rows sort before `focusId` — owned rows newer than
   * it when it is owned; every owned row and newer shared ones when it is
   * shared — or null when the filter does not admit it.
   */
  libraryPosition(filter: LibraryFilter, focusId: string): Promise<number | null>;
  /**
   * How many files a person owns and how many bytes they hold, earlier
   * versions' bytes included. A file copied from SharePoint or OneDrive is
   * left out: it lives, and is counted, there.
   */
  ownedTotals(ownerSubject: string): Promise<{ count: number; bytes: number }>;
  /** How many of these ids are artifacts that exist. */
  countExisting(artifactIds: string[]): Promise<number>;

  /** The rows of the selection, oldest first (ties by id), that still need OCR (`needs_ocr`). */
  listNeedingOcr(selection: ArtifactChatSelection): Promise<ArtifactRecord[]>;
  /**
   * The rows of the selection not yet sent with a message, with their
   * sealed text, oldest first (ties by id).
   */
  listUnsent(selection: ArtifactChatSelection): Promise<ArtifactWithTextRecord[]>;

  /** Inserts one row and returns it as stored. Rejects on a duplicate id (23505). */
  create(input: NewArtifactRecord): Promise<ArtifactRecord>;
  /** Changes one row; false when there is no such row. */
  update(artifactId: string, patch: ArtifactPatch): Promise<boolean>;
  /** The owner renames their own row; false when it is not theirs or not there. */
  rename(input: { artifactId: string; ownerSubject: string; filename: string }): Promise<boolean>;
  /** Deletes the row (its references cascade); false when there was none. */
  delete(artifactId: string): Promise<boolean>;
  /**
   * Hands the row to `newOwnerSubject`: the owner changes, the new owner's
   * own share goes (owners need none), and every other share is re-owned
   * by them. One transaction.
   */
  transferOwnership(artifactId: string, newOwnerSubject: string): Promise<void>;
  /**
   * Gives `targetId` the content of `sourceId` — bytes' key, name, type,
   * size, sealed text, extract and digest status — clears its digest
   * (summary, keywords, search terms), and deletes the source row. One
   * transaction; false (nothing changed) when either row is missing.
   */
  adoptContent(targetId: string, sourceId: string): Promise<boolean>;
  /**
   * Stores a digest — summary, keywords and the search terms the library
   * matches (keywords weighted over the summary) — as `done`; null marks
   * the digest `failed`.
   */
  storeDigest(
    artifactId: string,
    digest: { summary: string; keywords: string[] } | null
  ): Promise<void>;
  /** Gives `targetId` the digest `summary`/`keywords` and the search terms `sourceId` has, as `done`. */
  copyDigest(input: {
    targetId: string;
    sourceId: string;
    summary: string;
    keywords: string[];
  }): Promise<void>;
  /**
   * Claims one row for a digest: `pending` becomes `running`, and so does a
   * `running` last updated before `staleBefore`. False when not claimed.
   */
  claimDigest(artifactId: string, staleBefore: Date): Promise<boolean>;
  /**
   * Marks an OCR run started at `now`, unless one started at or after
   * `staleBefore` is still in flight. False when not claimed.
   */
  claimOcr(artifactId: string, now: Date, staleBefore: Date): Promise<boolean>;

  /**
   * Attaches an artifact to a space, or — already attached — sets the
   * mode, keeping the row. Returns the reference's id.
   */
  addReference(input: {
    artifactId: string;
    spaceId: string;
    mode: string;
    addedBy: string;
  }): Promise<string>;
  /** False when the space does not hold the artifact. */
  setReferenceMode(input: { artifactId: string; spaceId: string; mode: string }): Promise<boolean>;
  /** Detaches; false when the space did not hold it. */
  removeReference(input: { artifactId: string; spaceId: string }): Promise<boolean>;
  /**
   * The stored objects of every attachment in these chats, each one's
   * earlier versions included, by id then key; an empty list reads none.
   */
  listBlobsInChats(chatIds: readonly string[]): Promise<ArtifactBlobRecord[]>;
  /**
   * The artifacts in these chats that must outlive them, by id: a space
   * holds one, a person is shared it, or someone other than the chat's
   * owner owns it. An empty list reads none.
   */
  listKeptInChats(chatIds: readonly string[]): Promise<ArtifactKeptRecord[]>;
  /**
   * The files of these chats that are only a copy of one kept in
   * SharePoint or OneDrive, and whose bytes can go: in step with the
   * original (no version of its own waiting to be saved back), the chat
   * owner's own, held by no space and shared with nobody. By id; an empty list reads none.
   */
  listCopiesInChats(chatIds: readonly string[]): Promise<ArtifactBlobRecord[]>;
  /** The same, of every archived chat: for the one pass over chats archived before copies were dropped. */
  listCopiesInArchivedChats(): Promise<ArtifactBlobRecord[]>;
  /** Clears `chat_id` on these rows, leaving everything else; returns how many. */
  detachFromChats(artifactIds: readonly string[]): Promise<number>;
}

/**
 * What the knowledge index holds of a file: its name and its digest, never
 * its text, which stays sealed under the file's own key.
 */
export interface ArtifactIndexRecord {
  id: string;
  ownerSubject: string;
  filename: string;
  contentType: string;
  origin: string;
  summary: string | null;
  keywords: string[];
  updatedAt: Date;
  /** Tells one state of the name, owner and digest from another; kept on the entry to compare. */
  stamp: string;
}

/** An artifact a chat's delete must not take with it. */
export interface ArtifactKeptRecord {
  id: string;
  chatId: string;
  ownerSubject: string;
  keyKind: string;
}

/** Where one chat attachment's bytes live. */
export interface ArtifactBlobRecord {
  id: string;
  chatId: string | null;
  blobKey: string;
}
