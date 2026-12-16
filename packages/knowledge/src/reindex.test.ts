/**
 * why: a null cursor (the first batch of a run) used to reach the database
 * as `id > ''`. `id` is a uuid column, so Postgres rejected the empty
 * string before any row could be read. The cursor filter must be omitted
 * entirely on the first batch, not defaulted to an empty string. This runs
 * on a test database, so a malformed uuid is refused as it would be in
 * production.
 */

jest.mock('@renkei/crypto', () => ({
  decryptContent: jest.fn((content: string) => ({ ok: true, val: content })),
}));

import { ok } from '@campfhir/safe-functions/helpers';
import { useTestDataStore } from '@renkei/db/testing';
import { reembedBatch } from './reindex';
import type { EmbeddingProvider } from './embeddings';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function chunk(n: number, chunkCount: number) {
  return {
    id: id(n),
    provider: 'jira',
    ref_id: `ENG-${n}#000${n}`,
    content: `text ${n}`,
    embedding: '[1,0,0]',
    metadata: { chunkCount, title: `Issue ${n}` },
  };
}

const embedder: EmbeddingProvider = {
  embed: jest.fn(async (texts: string[]) => ok(texts.map(() => [0, 1, 0]))),
};

const db = useTestDataStore();

beforeEach(async () => {
  await db.seed({ knowledge_chunks: [chunk(1, 2), chunk(2, 1), chunk(3, 3), chunk(4, 2)] });
});

describe('reembedBatch cursor filter', () => {
  it('omits the id filter on the first batch (cursor null)', async () => {
    const result = await reembedBatch(embedder, Buffer.alloc(32), null, 2);

    expect(result.ok && result.val).toMatchObject({
      processed: 2,
      done: false,
      cursor: id(3),
    });
  });

  it('continues after the cursor on a later batch, and re-embeds only multi-chunk rows', async () => {
    // why: no store read returns an embedding, so the writes are watched instead.
    const written = jest.spyOn(db.store.knowledgeChunks, 'setEmbedding');
    const result = await reembedBatch(embedder, Buffer.alloc(32), id(3), 64);

    expect(result.ok && result.val).toMatchObject({ processed: 1, done: true, cursor: id(4) });
    expect(written.mock.calls).toEqual([[id(4), [0, 1, 0]]]);
  });
});
