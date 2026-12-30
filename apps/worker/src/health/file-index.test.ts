/**
 * The file index sweep against a real database: a file gets one entry made
 * of its name and digest, a change to either rewrites it, a file in step
 * is left alone, and a deleted file's entry goes.
 */

jest.mock('@renkei/crypto', () => ({
  ...jest.requireActual<typeof import('@renkei/crypto')>('@renkei/crypto'),
  contentEncryptionKey: jest.fn(() => ({ ok: true, val: Buffer.alloc(32) })),
}));
jest.mock('@renkei/knowledge', () => ({
  ...jest.requireActual<typeof import('@renkei/knowledge')>('@renkei/knowledge'),
  resolveEmbeddingProvider: jest.fn(),
}));
jest.mock('../logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { randomUUID } from 'node:crypto';
import { ok, err } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { FILE_KNOWLEDGE_PROVIDER, type EmbeddingProvider } from '@renkei/knowledge';
import { useTestDataStore } from '@renkei/db/testing';
import { fileIndexContent, sweepFileIndex } from './file-index';

const { resolveEmbeddingProvider } = jest.requireMock<{ resolveEmbeddingProvider: jest.Mock }>(
  '@renkei/knowledge'
);

useTestDataStore();

/** What was sent to be embedded, in order. */
let embedded: string[] = [];
const embedder: { embed: jest.MockedFunction<EmbeddingProvider['embed']> } = {
  embed: jest.fn(async (texts) => {
    embedded.push(...texts);
    return ok(texts.map(() => [1, 0, 0]));
  }),
};

beforeEach(() => {
  embedded = [];
  embedder.embed.mockClear();
  resolveEmbeddingProvider.mockResolvedValue(embedder);
});

async function upload(filename: string, ownerSubject = 'ann'): Promise<string> {
  const id = randomUUID();
  await getDataStore().artifacts.create({
    id,
    ownerSubject,
    chatId: null,
    messageId: null,
    origin: 'upload',
    keyKind: 'artifact',
    keyRef: null,
    blobKey: `blob/${id}`,
    filename,
    contentType: 'text/plain',
    sizeBytes: 12,
    extractedText: 'sealed',
    extractStatus: 'done',
    digestStatus: 'pending',
  });
  return id;
}

const entryOf = async (id: string) =>
  (await getDataStore().knowledgeChunks.objectMetadata(FILE_KNOWLEDGE_PROVIDER, [id])).find(
    (entry) => entry.refId === id
  )?.metadata;

describe('what is indexed of a file', () => {
  it('is its name over its summary, and its name alone without one', () => {
    expect(fileIndexContent({ filename: 'Plan.docx', summary: ' The rollout plan. ' })).toBe(
      '# Plan.docx\n\nThe rollout plan.'
    );
    expect(fileIndexContent({ filename: 'scan.png', summary: null })).toBe('# scan.png');
  });
});

describe('sweepFileIndex', () => {
  it('gives a new file an entry under its owner, by name, and never its text', async () => {
    const id = await upload('Rota.xlsx');

    await sweepFileIndex();

    expect(await entryOf(id)).toMatchObject({
      kind: 'file',
      title: 'Rota.xlsx',
      scopeKey: 'ann',
      artifactId: id,
      url: `/chat/artifacts?artifact=${id}`,
    });
    expect(embedded.join('\n')).toContain('Rota.xlsx');
    expect(embedded.join('\n')).not.toContain('sealed');
  });

  it('leaves a file in step alone, and writes its entry again when its digest lands or its name changes', async () => {
    const id = await upload('Notes.txt');
    await sweepFileIndex();
    embedder.embed.mockClear();

    await sweepFileIndex();
    expect(embedder.embed).not.toHaveBeenCalled();

    await getDataStore().artifacts.storeDigest(id, {
      summary: 'Minutes of the March steering group.',
      keywords: ['steering group', 'minutes'],
    });
    await sweepFileIndex();
    expect(embedded.join('\n')).toContain('Minutes of the March steering group.');

    await getDataStore().artifacts.rename({
      artifactId: id,
      ownerSubject: 'ann',
      filename: 'Steering minutes.txt',
    });
    await sweepFileIndex();
    expect(await entryOf(id)).toMatchObject({ title: 'Steering minutes.txt' });
    expect(await getDataStore().artifacts.listIndexPending(10)).toEqual([]);
  });

  it('a file handed to someone else is theirs in the index too', async () => {
    const id = await upload('Handover.md');
    await sweepFileIndex();

    await getDataStore().artifacts.transferOwnership(id, 'bob');
    await sweepFileIndex();

    expect(await entryOf(id)).toMatchObject({ scopeKey: 'bob' });
  });

  it('drops the entry of a file that was deleted', async () => {
    const id = await upload('Gone.txt');
    await sweepFileIndex();
    expect(await entryOf(id)).toBeDefined();

    await getDataStore().artifacts.delete(id);
    await sweepFileIndex();

    expect(await entryOf(id)).toBeUndefined();
  });

  it('with no embedding provider nothing is indexed, and deleted files’ entries still go', async () => {
    const gone = await upload('Gone.txt');
    await sweepFileIndex();
    await getDataStore().artifacts.delete(gone);
    const waiting = await upload('Waiting.txt');
    resolveEmbeddingProvider.mockResolvedValue(null);

    await sweepFileIndex();

    expect(await entryOf(gone)).toBeUndefined();
    expect(await entryOf(waiting)).toBeUndefined();
  });

  it('stops at the first file the embedder fails, and takes it up again on the next pass', async () => {
    const first = await upload('First.txt');
    const second = await upload('Second.txt');
    embedder.embed.mockResolvedValueOnce(err('EMBEDDING_FAILED', { message: 'down' }));

    await sweepFileIndex();
    expect(embedder.embed).toHaveBeenCalledTimes(1);
    expect(await entryOf(first)).toBeUndefined();
    expect(await entryOf(second)).toBeUndefined();

    await sweepFileIndex();
    expect(await entryOf(first)).toBeDefined();
    expect(await entryOf(second)).toBeDefined();
  });
});
