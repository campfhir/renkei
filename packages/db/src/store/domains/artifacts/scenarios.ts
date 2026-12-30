import type { Scenario } from '../../domain';
import type { Row } from '../../rows';
import type { DataStore } from '../../types';
import type { ArtifactChatSelection, ArtifactRecord, LibraryFilter } from './types';
import { ANN, BOB, CAT, CHAT, SPACE, at, chatWorld, uid } from '../chats/fixtures';

const A = {
  annUpload: uid(1001),
  annModel: uid(1002),
  annLibrary: uid(1003),
  bobShared: uid(1004),
  bobPrivate: uid(1005),
  annOcr: uid(1006),
  annSame: uid(1007),
};

function artifact(
  id: string,
  owner: string,
  minute: number,
  extra: Partial<Row<'artifacts'>> = {}
): Row<'artifacts'> {
  return {
    id,
    owner_subject: owner,
    chat_id: null,
    message_id: null,
    origin: 'upload',
    key_kind: 'artifact',
    key_ref: null,
    blob_key: `blob/${id}`,
    filename: `file-${minute}.txt`,
    content_type: 'text/plain',
    size_bytes: String(minute * 100),
    extracted_text: null,
    extract_status: 'none',
    digest_status: 'none',
    summary: null,
    keywords: [],
    search_vector: null,
    ocr_started_at: null,
    ocr_finished_at: null,
    ocr_pages: null,
    ocr_millis: null,
    created_at: at(minute),
    updated_at: at(minute),
    ...extra,
  };
}

/** A file's entry in the knowledge index, as the worker's sweep writes it. */
function indexEntry(n: number, artifactId: string, stamp: string) {
  return {
    id: uid(1900 + n),
    provider: 'artifact',
    ref_id: artifactId,
    content: 'enc',
    embedding: '[1,0,0]',
    metadata: { kind: 'file', stamp },
  };
}

const world = chatWorld();
const fixture = {
  ...world,
  artifacts: [
    artifact(A.annUpload, ANN, 1, {
      chat_id: CHAT.annA,
      filename: 'Invoices_March.pdf',
      content_type: 'application/pdf',
      extracted_text: 'sealed-text-é',
      key_kind: 'chat',
      key_ref: CHAT.annA,
    }),
    artifact(A.annModel, ANN, 2, { chat_id: CHAT.annA, origin: 'model', filename: 'chart.png' }),
    artifact(A.annLibrary, ANN, 3, {
      summary: 'Quarterly budget review',
      keywords: ['finance'],
      digest_status: 'done',
      search_vector: "'budget':2B 'financ':1A 'quarter':1B 'review':3B",
    }),
    artifact(A.bobShared, BOB, 4, { filename: 'bob invoice.csv' }),
    artifact(A.bobPrivate, BOB, 5),
    artifact(A.annOcr, ANN, 6, {
      ocr_started_at: at(7),
      ocr_finished_at: at(8),
      ocr_millis: 900,
      ocr_pages: 3,
    }),
    artifact(A.annSame, ANN, 6, { chat_id: CHAT.annA, filename: 'chart.png', ocr_millis: 50 }),
  ],
  artifact_references: [
    {
      id: uid(1101),
      artifact_id: A.annLibrary,
      space_id: SPACE.annChat,
      mode: 'always',
      added_by: ANN,
      created_at: at(2),
    },
    {
      id: uid(1102),
      artifact_id: A.annUpload,
      space_id: SPACE.annChat,
      added_by: ANN,
      created_at: at(1),
    },
    {
      id: uid(1103),
      artifact_id: A.annLibrary,
      space_id: SPACE.bobChat,
      added_by: BOB,
      created_at: at(3),
    },
  ],
};

const filter = (overrides: Partial<LibraryFilter> = {}): LibraryFilter => ({
  viewerSubject: ANN,
  sharedIds: [A.bobShared],
  show: 'all',
  spaceId: null,
  query: '',
  terms: [],
  ...overrides,
});
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
const page = { limit: 20, offset: 0 };

/** A write's now() is not compared: only that updated_at moved off the fixture's. */
const stamped = (record: ArtifactRecord | null) =>
  record ? { ...record, createdAt: null, updatedAt: record.updatedAt > at(1000) } : null;

/** The model's chart has changed once: version 1 kept, version 2 the file as it is. */
const source = (artifactId: string, itemId: string) => ({
  artifactId,
  connector: 'sharepoint',
  driveId: 'drive-1',
  itemId,
  webUrl: `https://contoso.sharepoint.com/sites/ops/${itemId}.xlsx`,
  organizationAccountId: null,
  contentTag: 'c:1',
});

const sourceFixture = {
  ...fixture,
  artifact_sources: [
    {
      artifact_id: A.annModel,
      connector: 'sharepoint',
      drive_id: 'drive-1',
      item_id: 'item-1',
      web_url: 'https://contoso.sharepoint.com/sites/ops/item-1.xlsx',
      created_at: at(2),
    },
  ],
};

const versionFixture = {
  ...fixture,
  artifact_versions: [
    {
      id: uid(1401),
      artifact_id: A.annModel,
      version: 1,
      blob_key: 'blob/chart-v1',
      filename: 'chart.png',
      content_type: 'image/png',
      size_bytes: '150',
      author_subject: ANN,
      author_kind: 'model',
      summary: 'Original',
      created_at: at(2),
    },
    {
      id: uid(1402),
      artifact_id: A.annModel,
      version: 2,
      blob_key: `blob/${A.annModel}`,
      filename: 'chart.png',
      content_type: 'image/png',
      size_bytes: '200',
      author_subject: ANN,
      author_kind: 'person',
      summary: 'Replaced the file',
      created_at: at(30),
    },
  ],
};
/** Three comments on the model's chart: two on slide 256 (one settled), one on slide 257. */
const commentFixture = {
  ...fixture,
  artifact_comments: [
    {
      id: uid(1501),
      artifact_id: A.annModel,
      part_id: '256',
      anchor: 'Slide 1',
      author_subject: ANN,
      body: 'sealed:tighten the title',
      resolved_at: at(20),
      created_at: at(10),
    },
    {
      id: uid(1502),
      artifact_id: A.annModel,
      part_id: '257',
      anchor: 'Slide 2',
      author_subject: BOB,
      body: 'sealed:wrong number',
      resolved_at: null,
      created_at: at(11),
    },
    {
      id: uid(1503),
      artifact_id: A.annModel,
      part_id: '256',
      anchor: 'Slide 1',
      author_subject: BOB,
      body: 'sealed:agreed',
      resolved_at: null,
      created_at: at(12),
    },
  ],
};
const where = (comments: { id: string; partId: string | null }[]) =>
  comments.map((comment) => [comment.id, comment.partId]);

const unnumbered = (version: { id: string } | null) => (version ? { ...version, id: null } : null);
const state = (blobKey: string, minute: number, summary: string, authorKind = 'person') => ({
  blobKey,
  filename: 'deck.pptx',
  contentType: 'application/vnd.ms-powerpoint',
  sizeBytes: minute * 10,
  authorSubject: ANN,
  authorKind,
  summary,
  createdAt: at(minute),
});

const W = {
  ocrA: uid(1011),
  ocrB: uid(1012),
  ocrOld: uid(1013),
  ocrBob: uid(1014),
  sent: uid(1015),
  temp: uid(1016),
  digestPending: uid(1017),
  digestStale: uid(1018),
  digestFresh: uid(1019),
};

const writeFixture = {
  ...fixture,
  chat_messages: [
    { id: uid(1301), chat_id: CHAT.annA, role: 'user', kind: 'text', content: 'hi', seq: 1 },
  ],
  artifacts: [
    ...fixture.artifacts,
    artifact(W.ocrA, ANN, 9, { chat_id: CHAT.annA, extract_status: 'needs_ocr' }),
    artifact(W.ocrB, ANN, 9, {
      chat_id: CHAT.annA,
      extract_status: 'needs_ocr',
      extracted_text: 'b',
    }),
    artifact(W.ocrOld, ANN, 8, { chat_id: CHAT.annA, extract_status: 'needs_ocr' }),
    artifact(W.ocrBob, BOB, 8, { chat_id: CHAT.annA, extract_status: 'needs_ocr' }),
    artifact(W.sent, ANN, 7, { chat_id: CHAT.annA, message_id: uid(1301) }),
    artifact(W.temp, ANN, 20, {
      blob_key: 'blob/replacement',
      filename: 'new.pdf',
      content_type: 'application/pdf',
      size_bytes: '777',
      extracted_text: 'sealed-replacement',
      extract_status: 'done',
      digest_status: 'pending',
    }),
    artifact(W.digestPending, ANN, 21, { digest_status: 'pending' }),
    artifact(W.digestStale, ANN, 22, { digest_status: 'running', updated_at: at(25) }),
    artifact(W.digestFresh, ANN, 23, { digest_status: 'running', updated_at: at(35) }),
  ],
  resource_access_grants: [
    ...(fixture.resource_access_grants ?? []),
    {
      id: uid(1401),
      resource_kind: 'artifact',
      resource_id: A.annLibrary,
      owner_subject: ANN,
      grantee_subject: BOB,
      role: 'viewer',
      created_at: at(3),
    },
    {
      id: uid(1402),
      resource_kind: 'artifact',
      resource_id: A.annLibrary,
      owner_subject: ANN,
      grantee_subject: CAT,
      role: 'viewer',
      created_at: at(4),
    },
    {
      id: uid(1403),
      resource_kind: 'artifact',
      resource_id: A.bobShared,
      owner_subject: BOB,
      grantee_subject: ANN,
      role: 'viewer',
      created_at: at(5),
    },
  ],
};

const selection = (overrides: Partial<ArtifactChatSelection> = {}): ArtifactChatSelection => ({
  ownerSubject: ANN,
  chatId: CHAT.annA,
  artifactIds: [W.ocrA, W.ocrB, W.ocrOld, W.ocrBob, W.sent, A.annUpload, A.annLibrary, uid(1)],
  ...overrides,
});

export const artifactScenarios: Scenario<DataStore>[] = [
  {
    method: 'artifacts.get',
    name: 'whole record; missing',
    fixture,
    run: async (store) => [await store.artifacts.get(A.annOcr), await store.artifacts.get(uid(1))],
  },
  {
    method: 'artifacts.getMany',
    name: 'oldest first, ties by id, unknown left out',
    fixture,
    run: async (store) => [
      ids(await store.artifacts.getMany([A.annSame, A.annOcr, A.annUpload, uid(1)])),
      await store.artifacts.getMany([]),
    ],
  },
  {
    method: 'artifacts.listByChat',
    name: 'per chat, by origin',
    fixture,
    run: async (store) => [
      ids(await store.artifacts.listByChat(CHAT.annA)),
      ids(await store.artifacts.listByChat(CHAT.annA, { origin: 'model' })),
      await store.artifacts.listByChat(CHAT.annB),
    ],
  },
  {
    method: 'artifacts.findInChat',
    name: "by id or newest by name, owner's own only",
    fixture,
    run: async (store) => {
      const find = (input: { ownerSubject: string; id: string | null; filename: string | null }) =>
        store.artifacts.findInChat({ chatId: CHAT.annA, ...input }).then((row) => row?.id ?? null);
      return [
        await find({ ownerSubject: ANN, id: A.annUpload, filename: null }),
        await find({ ownerSubject: ANN, id: null, filename: 'chart.png' }),
        await find({ ownerSubject: BOB, id: A.annUpload, filename: null }),
        await find({ ownerSubject: ANN, id: null, filename: null }),
        await find({ ownerSubject: ANN, id: null, filename: 'nope' }),
      ];
    },
  },
  {
    method: 'artifacts.getText',
    name: 'sealed text or null',
    fixture,
    run: async (store) => [
      await store.artifacts.getText(A.annUpload),
      await store.artifacts.getText(A.annModel),
      await store.artifacts.getText(uid(1)),
    ],
  },
  {
    method: 'artifacts.textLengths',
    name: 'characters, zero without text',
    fixture,
    run: async (store) => [
      await store.artifacts.textLengths([A.annModel, A.annUpload, uid(1)]),
      await store.artifacts.textLengths([]),
    ],
  },
  {
    method: 'artifacts.alwaysTextLengths',
    name: "the space's always files, one left out",
    fixture: {
      ...fixture,
      artifact_references: [
        ...fixture.artifact_references,
        {
          id: uid(1104),
          artifact_id: A.annUpload,
          space_id: SPACE.bobChat,
          mode: 'always',
          added_by: BOB,
          created_at: at(4),
        },
      ],
    },
    run: async (store) => [
      await store.artifacts.alwaysTextLengths(SPACE.annChat, null),
      await store.artifacts.alwaysTextLengths(SPACE.bobChat, null),
      await store.artifacts.alwaysTextLengths(SPACE.bobChat, A.annUpload),
    ],
  },
  {
    method: 'artifacts.listForSpace',
    name: 'in attach order, with the reference',
    fixture,
    run: async (store) => [
      await store.artifacts.listForSpace(SPACE.annChat),
      await store.artifacts.listForSpace(SPACE.annCode),
    ],
  },
  {
    method: 'artifacts.getForSpace',
    name: 'held or not',
    fixture,
    run: async (store) => [
      (await store.artifacts.getForSpace(SPACE.bobChat, A.annLibrary))?.referenceId,
      await store.artifacts.getForSpace(SPACE.bobChat, A.annUpload),
    ],
  },
  {
    method: 'artifacts.listReferences',
    name: 'every space holding it',
    fixture,
    run: async (store) => [
      await store.artifacts.listReferences(A.annLibrary),
      await store.artifacts.listReferences(A.bobPrivate),
    ],
  },
  {
    method: 'artifacts.referenceCounts',
    name: 'held ones only',
    fixture,
    run: async (store) => [
      await store.artifacts.referenceCounts([A.annUpload, A.annLibrary, A.bobPrivate]),
      await store.artifacts.referenceCounts([]),
    ],
  },
  {
    method: 'artifacts.spacesUsing',
    name: 'with names, attach order',
    fixture,
    run: async (store) => [
      await store.artifacts.spacesUsing([A.annLibrary, A.annUpload]),
      await store.artifacts.spacesUsing([]),
    ],
  },
  {
    method: 'artifacts.listOwned',
    name: 'newest first, ties by id',
    fixture,
    run: async (store) => [
      ids(await store.artifacts.listOwned(ANN)),
      await store.artifacts.listOwned('nobody'),
    ],
  },
  {
    method: 'artifacts.listIndexPending',
    name: 'files with no index entry, or one made from another name, owner or digest; oldest change first',
    fixture: {
      artifacts: [
        artifact(uid(1101), ANN, 5, { filename: 'never-indexed.txt' }),
        artifact(uid(1102), ANN, 3, {
          filename: 'Plan.docx',
          summary: 'The rollout plan.',
          keywords: ['rollout', 'plan'],
          digest_status: 'done',
        }),
        artifact(uid(1103), BOB, 4, { filename: 'renamed-since.txt' }),
        artifact(uid(1104), BOB, 2, { filename: 'handed-over.txt' }),
        artifact(uid(1105), ANN, 1, { filename: 'in-step.txt' }),
      ],
      knowledge_chunks: [
        // In step: the stamp is the one the file's name, owner and digest give now.
        indexEntry(1, uid(1105), 'c91e7d7c932aba9c5b836460437fa269'),
        indexEntry(2, uid(1103), 'stamp-of-the-old-name'),
        indexEntry(3, uid(1104), 'stamp-of-the-old-owner'),
        // Somebody else's row under the same ref is not a file's entry.
        { ...indexEntry(4, uid(1101), 'x'), provider: 'note' },
      ],
    },
    run: async (store) => {
      const pending = await store.artifacts.listIndexPending(10);
      return [
        pending.map(({ stamp: _stamp, ...file }) => file),
        pending.every((file) => /^[0-9a-f]{32}$/.test(file.stamp)),
        (await store.artifacts.listIndexPending(2)).map((file) => file.filename),
      ];
    },
  },
  {
    method: 'artifacts.listIndexOrphans',
    name: 'index entries whose file is gone, by id; other providers’ rows are left alone',
    fixture: {
      artifacts: [artifact(uid(1101), ANN, 1)],
      knowledge_chunks: [
        indexEntry(1, uid(1101), 'a'),
        indexEntry(2, uid(1199), 'b'),
        indexEntry(3, uid(1198), 'c'),
        { ...indexEntry(4, uid(1197), 'd'), provider: 'note' },
      ],
    },
    run: async (store) => [
      await store.artifacts.listIndexOrphans(10),
      await store.artifacts.listIndexOrphans(1),
    ],
  },
  {
    method: 'artifacts.ocrSamples',
    name: 'finished runs, unfinished ones first as Postgres orders nulls',
    fixture,
    run: async (store) => [
      await store.artifacts.ocrSamples(10),
      await store.artifacts.ocrSamples(1),
    ],
  },
  {
    method: 'artifacts.libraryCount',
    name: 'kinds, space, words in names and digests',
    fixture,
    run: async (store) => [
      await store.artifacts.libraryCount(filter()),
      await store.artifacts.libraryCount(filter({ show: 'uploaded' })),
      await store.artifacts.libraryCount(filter({ show: 'generated' })),
      await store.artifacts.libraryCount(filter({ show: 'shared' })),
      await store.artifacts.libraryCount(filter({ show: 'shared', sharedIds: [] })),
      await store.artifacts.libraryCount(filter({ spaceId: SPACE.annChat })),
      await store.artifacts.libraryCount(filter({ query: 'invoice', terms: ['invoice'] })),
      await store.artifacts.libraryCount(filter({ query: 'budget', terms: ['budget'] })),
      await store.artifacts.libraryCount(filter({ query: 's_m', terms: ['s_m'] })),
      await store.artifacts.libraryCount(filter({ viewerSubject: 'nobody', sharedIds: [] })),
    ],
  },
  {
    method: 'artifacts.libraryRows',
    name: 'owned first, newest first, ties by id, paged',
    fixture,
    run: async (store) => [
      ids(await store.artifacts.libraryRows(filter(), { limit: 10, offset: 0 })),
      ids(await store.artifacts.libraryRows(filter(), { limit: 2, offset: 2 })),
      ids(
        await store.artifacts.libraryRows(filter({ query: 'march', terms: ['march'] }), {
          limit: 10,
          offset: 0,
        })
      ),
      await store.artifacts.libraryRows(filter({ show: 'shared', sharedIds: [] }), {
        limit: 10,
        offset: 0,
      }),
    ],
  },
  {
    method: 'artifacts.libraryPosition',
    name: 'owned and shared focus; outside the filter is null',
    fixture,
    run: async (store) => [
      await store.artifacts.libraryPosition(filter(), A.annUpload),
      await store.artifacts.libraryPosition(filter(), A.annOcr),
      await store.artifacts.libraryPosition(filter(), A.bobShared),
      await store.artifacts.libraryPosition(filter(), A.bobPrivate),
      await store.artifacts.libraryPosition(filter({ show: 'generated' }), A.annUpload),
    ],
  },
  {
    method: 'artifacts.ownedTotals',
    name: 'count and bytes; none',
    fixture,
    run: async (store) => [
      await store.artifacts.ownedTotals(ANN),
      await store.artifacts.ownedTotals('nobody'),
    ],
  },
  {
    method: 'artifacts.ownedTotals',
    name: 'a file copied from SharePoint is not counted, nor are its versions',
    fixture: { ...versionFixture, artifact_sources: sourceFixture.artifact_sources },
    run: async (store) => [
      await store.artifacts.ownedTotals(ANN),
      await store.artifacts.ownedTotals(BOB),
    ],
  },
  {
    method: 'artifacts.ownedTotals',
    name: 'an earlier version’s bytes count, the current version’s only once',
    fixture: versionFixture,
    run: async (store) => [
      await store.artifacts.ownedTotals(ANN),
      await store.artifacts.ownedTotals(BOB),
    ],
  },
  {
    method: 'artifacts.listComments',
    name: 'oldest first; none for a file nobody has commented on',
    fixture: commentFixture,
    run: async (store) => [
      await store.artifacts.listComments(A.annModel),
      await store.artifacts.listComments(A.annUpload),
    ],
  },
  {
    method: 'artifacts.addComment',
    name: 'on a part, and on the file as a whole',
    fixture: commentFixture,
    run: async (store) => {
      const added = await store.artifacts.addComment({
        artifactId: A.annUpload,
        partId: null,
        anchor: 'The file',
        authorSubject: BOB,
        body: 'sealed:looks good',
      });
      return [
        { ...added, id: null, createdAt: null },
        (await store.artifacts.listComments(A.annUpload)).length,
      ];
    },
  },
  {
    method: 'artifacts.resolveComment',
    name: 'settles one and opens it again; not another file’s',
    fixture: commentFixture,
    run: async (store) => [
      await store.artifacts.resolveComment({
        artifactId: A.annModel,
        id: uid(1502),
        resolvedAt: new Date(at(40)),
      }),
      await store.artifacts.resolveComment({
        artifactId: A.annModel,
        id: uid(1501),
        resolvedAt: null,
      }),
      await store.artifacts.resolveComment({
        artifactId: A.annUpload,
        id: uid(1503),
        resolvedAt: new Date(at(40)),
      }),
      (await store.artifacts.listComments(A.annModel)).map((row) => [row.id, row.resolvedAt]),
    ],
  },
  {
    method: 'artifacts.deleteComment',
    name: 'the author’s own when an author is named; any when none is',
    fixture: commentFixture,
    run: async (store) => [
      await store.artifacts.deleteComment({
        artifactId: A.annModel,
        id: uid(1502),
        authorSubject: ANN,
      }),
      await store.artifacts.deleteComment({
        artifactId: A.annModel,
        id: uid(1503),
        authorSubject: BOB,
      }),
      await store.artifacts.deleteComment({ artifactId: A.annModel, id: uid(1502) }),
      await store.artifacts.deleteComment({ artifactId: A.annUpload, id: uid(1501) }),
      where(await store.artifacts.listComments(A.annModel)),
    ],
  },
  {
    method: 'artifacts.remapComments',
    name: 'comments follow parts that swap ids, and go to the file when a part is gone',
    fixture: commentFixture,
    run: async (store) => {
      await store.artifacts.remapComments(A.annModel, { '256': '257', '257': '256' });
      const swapped = where(await store.artifacts.listComments(A.annModel));
      await store.artifacts.remapComments(A.annModel, { '256': null });
      await store.artifacts.remapComments(A.annModel, {});
      return [swapped, where(await store.artifacts.listComments(A.annModel))];
    },
  },
  {
    method: 'artifacts.setSource',
    name: 'a file has one source; saying it again replaces it and forgets what was saved',
    fixture,
    run: async (store) => {
      await store.artifacts.setSource(source(A.annUpload, 'item-1'));
      await store.artifacts.markSourceSaved(A.annUpload, 2, at(9), 'c:2');
      const first = await store.artifacts.getSource(A.annUpload);
      await store.artifacts.setSource({ ...source(A.annUpload, 'item-2'), connector: 'onedrive' });
      return [first, await store.artifacts.getSource(A.annUpload)];
    },
  },
  {
    method: 'artifacts.getSource',
    name: 'null for a file copied from nowhere',
    fixture: sourceFixture,
    run: async (store) => [
      await store.artifacts.getSource(A.annModel),
      await store.artifacts.getSource(A.annUpload),
    ],
  },
  {
    method: 'artifacts.listSources',
    name: 'of the files named that have one',
    fixture: sourceFixture,
    run: async (store) => [
      await store.artifacts.listSources([A.annModel, A.annUpload, A.bobShared]),
      await store.artifacts.listSources([]),
    ],
  },
  {
    method: 'artifacts.markSourceSaved',
    name: 'notes the version written over the original, and when',
    fixture: sourceFixture,
    run: async (store) => {
      await store.artifacts.markSourceSaved(A.annModel, 3, at(9), 'c:7');
      await store.artifacts.markSourceSaved(A.annUpload, 1, at(9), null);
      return [
        await store.artifacts.getSource(A.annModel),
        await store.artifacts.getSource(A.annUpload),
      ];
    },
  },
  {
    method: 'artifacts.dropVersions',
    name: 'the file reads as version 1 again; the keys only its versions named are handed back',
    fixture: versionFixture,
    run: async (store) => [
      await store.artifacts.dropVersions(A.annModel),
      await store.artifacts.listVersions(A.annModel),
      await store.artifacts.dropVersions(A.annUpload),
    ],
  },
  {
    method: 'artifacts.rewindVersions',
    name: 'the later versions go and the one stepped back to is told by the new bytes; no such version changes nothing',
    fixture: versionFixture,
    run: async (store) => [
      await store.artifacts.rewindVersions(A.annModel, 3, 'blob/again'),
      await store.artifacts.rewindVersions(A.annModel, 1, 'blob/again'),
      (await store.artifacts.listVersions(A.annModel)).map((row) => [row.version, row.blobKey]),
      await store.artifacts.rewindVersions(A.annUpload, 1, 'blob/again'),
    ],
  },
  {
    method: 'artifacts.listVersions',
    name: 'newest first; none for a file that never changed',
    fixture: versionFixture,
    run: async (store) => [
      await store.artifacts.listVersions(A.annModel),
      await store.artifacts.listVersions(A.annUpload),
    ],
  },
  {
    method: 'artifacts.getVersion',
    name: 'by number, of that artifact only',
    fixture: versionFixture,
    run: async (store) => [
      await store.artifacts.getVersion(A.annModel, 1),
      await store.artifacts.getVersion(A.annModel, 3),
      await store.artifacts.getVersion(A.annUpload, 1),
    ],
  },
  {
    method: 'artifacts.recordVersion',
    name: 'a first change records what it was as 1 and what it became as 2; later ones only the next',
    fixture: versionFixture,
    run: async (store) => [
      unnumbered(
        await store.artifacts.recordVersion({
          artifactId: A.annUpload,
          previous: state('blob/was', 1, 'Original', 'model'),
          next: state('blob/became', 40, 'Moved slide 3'),
        })
      ),
      (await store.artifacts.listVersions(A.annUpload)).map(unnumbered),
      unnumbered(
        await store.artifacts.recordVersion({
          artifactId: A.annModel,
          previous: state('blob/ignored', 1, 'Original'),
          next: state('blob/third', 50, 'Restored version 1'),
        })
      ),
      (await store.artifacts.listVersions(A.annModel)).map((row) => [row.version, row.blobKey]),
      await store.artifacts.recordVersion({
        artifactId: uid(1),
        previous: state('blob/x', 1, 'Original'),
        next: state('blob/y', 2, 'Replaced the file'),
      }),
    ],
  },
  {
    method: 'artifacts.countExisting',
    name: 'known ids',
    fixture,
    run: async (store) => [
      await store.artifacts.countExisting([A.annUpload, A.bobShared, uid(1)]),
      await store.artifacts.countExisting([]),
    ],
  },
  {
    method: 'artifacts.listNeedingOcr',
    name: 'the owner’s needs_ocr rows of the chat and ids, oldest first, ties by id',
    fixture: writeFixture,
    run: async (store) => [
      ids(await store.artifacts.listNeedingOcr(selection())),
      ids(await store.artifacts.listNeedingOcr(selection({ ownerSubject: BOB }))),
      ids(await store.artifacts.listNeedingOcr(selection({ chatId: CHAT.annB }))),
      await store.artifacts.listNeedingOcr(selection({ artifactIds: [] })),
    ],
  },
  {
    method: 'artifacts.listUnsent',
    name: 'unsent rows of the selection with their text, oldest first, ties by id',
    fixture: writeFixture,
    run: async (store) => [
      (await store.artifacts.listUnsent(selection())).map((row) => [row.id, row.extractedText]),
      await store.artifacts.listUnsent(selection({ ownerSubject: CAT })),
      await store.artifacts.listUnsent(selection({ artifactIds: [] })),
    ],
  },
  {
    method: 'artifacts.create',
    name: 'inserted with its key and statuses',
    fixture,
    run: async (store) => {
      const input = {
        id: uid(1201),
        ownerSubject: ANN,
        chatId: CHAT.annB,
        messageId: null,
        origin: 'model',
        keyKind: 'chat',
        keyRef: CHAT.annB,
        blobKey: 'blob/new',
        filename: 'new.txt',
        contentType: 'text/plain',
        sizeBytes: 12,
        extractedText: 'sealed-new',
        extractStatus: 'done',
        digestStatus: 'pending',
      };
      const created = await store.artifacts.create(input);
      return [
        stamped(created),
        stamped(await store.artifacts.get(uid(1201))),
        await store.artifacts.getText(uid(1201)),
        ids(await store.artifacts.listByChat(CHAT.annB)),
      ];
    },
  },
  {
    method: 'artifacts.update',
    name: 'only the given fields, updated_at as given or now; missing row false',
    fixture,
    run: async (store) => [
      await store.artifacts.update(A.annUpload, {
        keyKind: 'artifact',
        keyRef: null,
        extractedText: 'resealed',
        updatedAt: at(50),
      }),
      await store.artifacts.get(A.annUpload),
      await store.artifacts.getText(A.annUpload),
      await store.artifacts.update(A.annOcr, {
        extractStatus: 'done',
        digestStatus: 'pending',
        ocrStartedAt: null,
        ocrFinishedAt: at(60),
        ocrMillis: 1234,
        ocrPages: 7,
        updatedAt: at(60),
      }),
      await store.artifacts.get(A.annOcr),
      await store.artifacts.update(A.annModel, { extractedText: null, ocrStartedAt: at(70) }),
      stamped(await store.artifacts.get(A.annModel)),
      await store.artifacts.getText(A.annModel),
      await store.artifacts.update(uid(1), { extractStatus: 'done' }),
      await store.artifacts.get(A.bobShared),
    ],
  },
  {
    method: 'artifacts.rename',
    name: 'the owner’s row only',
    fixture,
    run: async (store) => [
      await store.artifacts.rename({ artifactId: A.bobShared, ownerSubject: ANN, filename: 'x' }),
      await store.artifacts.rename({
        artifactId: A.annModel,
        ownerSubject: ANN,
        filename: 'y.png',
      }),
      await store.artifacts.rename({ artifactId: uid(1), ownerSubject: ANN, filename: 'z' }),
      (await store.artifacts.get(A.bobShared))?.filename,
      (await store.artifacts.get(A.annModel))?.filename,
    ],
  },
  {
    method: 'artifacts.delete',
    name: 'the row goes and its references with it; twice is false',
    fixture,
    run: async (store) => [
      await store.artifacts.delete(A.annLibrary),
      await store.artifacts.delete(A.annLibrary),
      await store.artifacts.get(A.annLibrary),
      await store.artifacts.listReferences(A.annLibrary),
      ids(await store.artifacts.listForSpace(SPACE.annChat)),
      await store.artifacts.countExisting([A.annUpload, A.bobShared]),
    ],
  },
  {
    method: 'artifacts.transferOwnership',
    name: 'new owner; their own share gone, the rest re-owned, other resources untouched',
    fixture: writeFixture,
    run: async (store) => {
      await store.artifacts.transferOwnership(A.annLibrary, BOB);
      const grants = (owner: string, id: string) =>
        store.resourceGrants
          .listForOwner(owner, 'artifact', id)
          .then((rows) => rows.map((row) => [row.id, row.granteeSubject]));
      return [
        (await store.artifacts.get(A.annLibrary))?.ownerSubject,
        await grants(BOB, A.annLibrary),
        await grants(ANN, A.annLibrary),
        await grants(BOB, A.bobShared),
        (await store.artifacts.get(A.annUpload))?.ownerSubject,
      ];
    },
  },
  {
    method: 'artifacts.adoptContent',
    name: 'the target takes the source’s content, loses its digest; the source goes',
    fixture: writeFixture,
    run: async (store) => [
      await store.artifacts.adoptContent(A.annLibrary, W.temp),
      stamped(await store.artifacts.get(A.annLibrary)),
      await store.artifacts.getText(A.annLibrary),
      await store.artifacts.get(W.temp),
      await store.artifacts.listReferences(A.annLibrary),
      await store.artifacts.libraryCount(filter({ terms: ['budget'], query: 'budget' })),
      await store.artifacts.adoptContent(A.annUpload, uid(1)),
      await store.artifacts.adoptContent(uid(1), A.annModel),
      (await store.artifacts.get(A.annModel))?.filename,
    ],
  },
  {
    method: 'artifacts.storeDigest',
    name: 'done with search terms, or failed',
    fixture,
    run: async (store) => {
      await store.artifacts.storeDigest(A.annModel, {
        summary: 'A bar chart of sales',
        keywords: ['chart', 'sales'],
      });
      await store.artifacts.storeDigest(A.annUpload, null);
      return [
        stamped(await store.artifacts.get(A.annModel)),
        stamped(await store.artifacts.get(A.annUpload)),
        ids(await store.artifacts.libraryRows(filter({ terms: ['sales'], query: 'sales' }), page)),
      ];
    },
  },
  {
    method: 'artifacts.copyDigest',
    name: 'summary and keywords as given, the source’s search terms',
    fixture,
    run: async (store) => {
      await store.artifacts.copyDigest({
        targetId: A.annModel,
        sourceId: A.annLibrary,
        summary: 'Quarterly budget review',
        keywords: ['finance'],
      });
      await store.artifacts.copyDigest({
        targetId: A.annOcr,
        sourceId: A.annUpload,
        summary: 'no terms',
        keywords: [],
      });
      return [
        await store.artifacts.get(A.annModel),
        await store.artifacts.get(A.annOcr),
        ids(
          await store.artifacts.libraryRows(filter({ terms: ['budget'], query: 'budget' }), page)
        ),
        ids(await store.artifacts.libraryRows(filter({ terms: ['terms'], query: 'terms' }), page)),
      ];
    },
  },
  {
    method: 'artifacts.claimDigest',
    name: 'pending, or running gone stale; once',
    fixture: writeFixture,
    run: async (store) => [
      await store.artifacts.claimDigest(W.digestPending, at(30)),
      await store.artifacts.claimDigest(W.digestPending, at(30)),
      await store.artifacts.claimDigest(W.digestStale, at(30)),
      await store.artifacts.claimDigest(W.digestFresh, at(30)),
      await store.artifacts.claimDigest(A.annLibrary, at(30)),
      await store.artifacts.claimDigest(uid(1), at(30)),
      (await store.artifacts.getMany([W.digestPending, W.digestStale, W.digestFresh])).map(
        (row) => row.digestStatus
      ),
    ],
  },
  {
    method: 'artifacts.claimOcr',
    name: 'none in flight, or a stale one; once',
    fixture,
    run: async (store) => [
      await store.artifacts.claimOcr(A.annModel, at(100), at(85)),
      await store.artifacts.claimOcr(A.annModel, at(101), at(86)),
      await store.artifacts.claimOcr(A.annOcr, at(100), at(85)),
      await store.artifacts.claimOcr(A.annOcr, at(100), at(7)),
      await store.artifacts.claimOcr(uid(1), at(100), at(85)),
      await store.artifacts.get(A.annModel),
      (await store.artifacts.get(A.annOcr))?.ocrStartedAt,
    ],
  },
  {
    method: 'artifacts.addReference',
    name: 'attached, or the mode reset in place keeping the row',
    fixture,
    run: async (store) => {
      const fresh = await store.artifacts.addReference({
        artifactId: A.annModel,
        spaceId: SPACE.annChat,
        mode: 'always',
        addedBy: ANN,
      });
      const again = await store.artifacts.addReference({
        artifactId: A.annLibrary,
        spaceId: SPACE.annChat,
        mode: 'on_demand',
        addedBy: BOB,
      });
      return [
        typeof fresh === 'string' && fresh.length === 36,
        again,
        (await store.artifacts.listReferences(A.annModel)).map((r) => [r.spaceId, r.mode]),
        await store.artifacts.listReferences(A.annLibrary),
      ];
    },
  },
  {
    method: 'artifacts.setReferenceMode',
    name: 'held: changed; not held: false',
    fixture,
    run: async (store) => [
      await store.artifacts.setReferenceMode({
        artifactId: A.annUpload,
        spaceId: SPACE.annChat,
        mode: 'always',
      }),
      await store.artifacts.setReferenceMode({
        artifactId: A.annUpload,
        spaceId: SPACE.bobChat,
        mode: 'always',
      }),
      await store.artifacts.listForSpace(SPACE.annChat),
    ],
  },
  {
    method: 'artifacts.removeReference',
    name: 'detached once; the artifact stays',
    fixture,
    run: async (store) => [
      await store.artifacts.removeReference({
        artifactId: A.annLibrary,
        spaceId: SPACE.bobChat,
      }),
      await store.artifacts.removeReference({
        artifactId: A.annLibrary,
        spaceId: SPACE.bobChat,
      }),
      await store.artifacts.listReferences(A.annLibrary),
      (await store.artifacts.get(A.annLibrary))?.id,
    ],
  },
  {
    method: 'artifacts.listBlobsInChats',
    name: 'attachments of the listed chats only, by id; none for an empty list',
    fixture,
    run: async (store) => [
      await store.artifacts.listBlobsInChats([CHAT.annA, CHAT.bobShared]),
      await store.artifacts.listBlobsInChats([CHAT.catPrivate]),
      await store.artifacts.listBlobsInChats([]),
    ],
  },
  {
    method: 'artifacts.listBlobsInChats',
    name: 'an attachment’s earlier versions too, its current bytes once',
    fixture: versionFixture,
    run: async (store) => store.artifacts.listBlobsInChats([CHAT.annA]),
  },
  {
    method: 'artifacts.listCopiesInChats',
    name: 'copies of a SharePoint file in the listed chats, less one with a change waiting and those a space or a person holds',
    fixture: {
      ...writeFixture,
      // Every file is a copy; one has a version of its own not yet saved back.
      artifact_sources: writeFixture.artifacts.map((row) => ({
        artifact_id: row.id,
        connector: 'sharepoint',
        drive_id: 'drive-1',
        item_id: `item-${row.id}`,
        web_url: 'https://contoso.sharepoint.com/sites/ops/file.xlsx',
        created_at: at(2),
      })),
      artifact_versions: [
        {
          id: uid(1501),
          artifact_id: W.ocrB,
          version: 1,
          blob_key: 'blob/ocr-b-was',
          filename: 'b.pdf',
          content_type: 'application/pdf',
          size_bytes: '10',
          author_subject: ANN,
          author_kind: 'person',
          summary: 'Original',
          created_at: at(9),
        },
      ],
    },
    run: async (store) => [
      ids(await store.artifacts.listCopiesInChats([CHAT.annA])),
      ids(await store.artifacts.listKeptInChats([CHAT.annA])),
      ids(await store.artifacts.listCopiesInChats([CHAT.bobShared, CHAT.catPrivate])),
      await store.artifacts.listCopiesInChats([]),
    ],
  },
  {
    method: 'artifacts.listCopiesInArchivedChats',
    name: 'the same copies, of archived chats only',
    fixture: {
      ...writeFixture,
      chats: (world.chats ?? []).map((chat) =>
        chat.id === CHAT.annA ? { ...chat, archived_at: at(50) } : chat
      ),
      artifact_sources: [W.ocrA, W.sent, A.bobShared].map((id) => ({
        artifact_id: id,
        connector: 'sharepoint',
        drive_id: 'drive-1',
        item_id: `item-${id}`,
        web_url: 'https://contoso.sharepoint.com/sites/ops/file.xlsx',
        created_at: at(2),
      })),
    },
    run: async (store) => ids(await store.artifacts.listCopiesInArchivedChats()),
  },
  {
    method: 'artifacts.listKeptInChats',
    name: 'referenced, shared or foreign-owned rows of the listed chats only, by id',
    fixture: writeFixture,
    run: async (store) => [
      await store.artifacts.listKeptInChats([CHAT.annA]),
      await store.artifacts.listKeptInChats([CHAT.bobShared, CHAT.catPrivate]),
      await store.artifacts.listKeptInChats([]),
    ],
  },
  {
    method: 'artifacts.detachFromChats',
    name: 'chat_id cleared on the named rows only; the rest, and an empty list, untouched',
    fixture: writeFixture,
    run: async (store) => [
      await store.artifacts.detachFromChats([A.annUpload, W.ocrBob, uid(1)]),
      await store.artifacts.detachFromChats([]),
      (await store.artifacts.get(A.annUpload))?.chatId,
      (await store.artifacts.get(A.annUpload))?.keyRef,
      (await store.artifacts.get(W.ocrBob))?.chatId,
      (await store.artifacts.get(A.annModel))?.chatId,
      await store.artifacts.listKeptInChats([CHAT.annA]),
      await store.artifacts.listBlobsInChats([CHAT.annA]).then((rows) => rows.length),
    ],
  },
];
