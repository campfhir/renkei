/**
 * The share index sweep against a real database, with the share itself
 * faked at the client: a share's files get one entry each from what the
 * connected accounts can list, a file in step is left alone, a file that
 * is gone loses its entry only after a whole walk, and nothing is read
 * but listings.
 */

jest.mock('@renkei/crypto', () => ({
  ...jest.requireActual<typeof import('@renkei/crypto')>('@renkei/crypto'),
  contentEncryptionKey: jest.fn(() => ({ ok: true, val: Buffer.alloc(32) })),
}));
jest.mock('@renkei/knowledge', () => ({
  ...jest.requireActual<typeof import('@renkei/knowledge')>('@renkei/knowledge'),
  resolveEmbeddingProvider: jest.fn(),
}));
jest.mock('@renkei/fileshares-client', () => ({ fsListFolder: jest.fn() }));
jest.mock('../logger', () => ({
  logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { ClientResult, WireEntry, WireListing } from '@renkei/fileshares-client';
import { SHARE_KNOWLEDGE_PROVIDER, type EmbeddingProvider } from '@renkei/knowledge';
import { shareFileContent, sweepShareIndex, walkShare } from './share-index';

const { resolveEmbeddingProvider } = jest.requireMock<{ resolveEmbeddingProvider: jest.Mock }>(
  '@renkei/knowledge'
);
const { fsListFolder } = jest.requireMock<{ fsListFolder: jest.Mock }>('@renkei/fileshares-client');

useTestDataStore();

let embedded: string[] = [];
const embedder: { embed: jest.MockedFunction<EmbeddingProvider['embed']> } = {
  embed: jest.fn(async (texts) => {
    embedded.push(...texts);
    return ok(texts.map(() => [1, 0, 0]));
  }),
};

const file = (path: string, modifiedAt = '2026-12-01T10:00:00.000Z'): WireEntry => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'file',
  size: 10,
  modifiedAt,
});
const dir = (path: string): WireEntry => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'dir',
  size: null,
  modifiedAt: null,
});

type Tree = Record<string, WireEntry[] | number>;

/** A share as one account sees it: a folder's entries, or the status it is refused with. */
function listing(tree: Tree): (path: string) => Promise<ClientResult<WireListing>> {
  return async (path) => {
    const at = tree[path];
    if (at === undefined || typeof at === 'number') {
      return {
        ok: false,
        err: { kind: 'op', type: 'refused', message: undefined, status: at ?? 404 },
      };
    }
    return { ok: true, val: { share: { id: 's', name: 'Team' }, path, entries: at } };
  };
}

async function share(name: string, subjects: string[]): Promise<string> {
  const store = getDataStore();
  const id = await store.fileShares.create({
    name,
    protocol: 'smb',
    host: 'files.example.com',
    port: null,
    shareName: 'team',
    rootPath: '/',
    caseInsensitive: true,
    enabled: true,
    hostKeyFingerprint: null,
  });
  for (const subject of subjects) {
    await store.fileShares.upsertConnection(id, subject, {
      username: subject,
      toolAccess: 'read',
      allowDelete: false,
      encryptedCredentials: 'sealed',
    });
  }
  return id;
}

const held = async (shareId: string) =>
  (
    await getDataStore().knowledgeChunks.scopeStamps(SHARE_KNOWLEDGE_PROVIDER, shareId, 'stamp')
  ).map((row) => row.refId.slice(shareId.length + 1));

/** Each account's view of each share, for the faked client. */
let views: Record<string, Tree> = {};

beforeEach(() => {
  embedded = [];
  views = {};
  embedder.embed.mockClear();
  resolveEmbeddingProvider.mockResolvedValue(embedder);
  fsListFolder.mockReset();
  fsListFolder.mockImplementation((target: { subject: string }, path: string) =>
    listing(views[target.subject] ?? {})(path)
  );
});

describe('one account’s walk of a share', () => {
  it('takes every file under the root, folder by folder', async () => {
    const walk = await walkShare(
      listing({
        '/': [file('/a.txt'), dir('/plans')],
        '/plans': [file('/plans/q1.docx'), dir('/plans/old')],
        '/plans/old': [file('/plans/old/q0.docx')],
      }),
      { folders: 10, files: 10 }
    );
    expect([...walk.files.keys()]).toEqual(['/a.txt', '/plans/q1.docx', '/plans/old/q0.docx']);
    expect(walk.whole).toBe(true);
  });

  it('passes over a folder the account may not open and is still whole', async () => {
    const walk = await walkShare(listing({ '/': [dir('/hr'), file('/a.txt')], '/hr': 403 }), {
      folders: 10,
      files: 10,
    });
    expect([...walk.files.keys()]).toEqual(['/a.txt']);
    expect(walk.whole).toBe(true);
  });

  it('is not whole when the share does not answer, a folder fails, or a bound is reached', async () => {
    expect((await walkShare(listing({ '/': 403 }), { folders: 10, files: 10 })).whole).toBe(false);
    expect(
      (await walkShare(listing({ '/': [dir('/x')], '/x': 500 }), { folders: 10, files: 10 })).whole
    ).toBe(false);
    const cut = await walkShare(listing({ '/': [file('/a'), file('/b'), file('/c')] }), {
      folders: 10,
      files: 2,
    });
    expect([...cut.files.keys()]).toEqual(['/a', '/b']);
    expect(cut.whole).toBe(false);
    expect(
      (await walkShare(listing({ '/': [dir('/x')], '/x': [] }), { folders: 1, files: 10 })).whole
    ).toBe(false);
  });
});

describe('what is indexed of a share’s file', () => {
  it('is its name over the share and folder it is in', () => {
    expect(shareFileContent('Team', { name: 'q1.docx', path: '/plans/q1.docx' })).toBe(
      '# q1.docx\n\nTeam /plans'
    );
    expect(shareFileContent('Team', { name: 'a.txt', path: '/a.txt' })).toBe('# a.txt\n\nTeam /');
  });
});

describe('the sweep', () => {
  it('indexes what any connected account can list, once each, and leaves a file in step alone', async () => {
    const id = await share('Team', ['ann', 'bob']);
    views.ann = { '/': [file('/a.txt'), dir('/hr')], '/hr': 403 };
    views.bob = { '/': [file('/a.txt'), dir('/hr')], '/hr': [file('/hr/pay.xlsx')] };

    await sweepShareIndex();
    expect(await held(id)).toEqual(['/a.txt', '/hr/pay.xlsx']);
    expect(embedded).toEqual(['# a.txt\n\nTeam /', '# pay.xlsx\n\nTeam /hr']);

    const [entry] = await getDataStore().knowledgeChunks.objectMetadata(SHARE_KNOWLEDGE_PROVIDER, [
      `${id}:/hr/pay.xlsx`,
    ]);
    expect(entry.metadata).toMatchObject({
      kind: 'file',
      title: 'pay.xlsx',
      shareId: id,
      shareName: 'Team',
      path: '/hr/pay.xlsx',
      folder: '/hr',
      scopeKey: id,
      url: `/api/fileshares/${id}/file?path=%2Fhr%2Fpay.xlsx`,
    });

    await sweepShareIndex();
    expect(embedder.embed).toHaveBeenCalledTimes(2);
  });

  it('writes a file again when it changed on another day, and drops one that is gone', async () => {
    const id = await share('Team', ['ann']);
    views.ann = { '/': [file('/a.txt'), file('/b.txt')] };
    await sweepShareIndex();

    views.ann = { '/': [file('/a.txt', '2026-12-09T08:00:00.000Z')] };
    await sweepShareIndex();
    expect(await held(id)).toEqual(['/a.txt']);
    expect(embedder.embed).toHaveBeenCalledTimes(3);
  });

  it('drops nothing when the share did not answer', async () => {
    const id = await share('Team', ['ann']);
    views.ann = { '/': [file('/a.txt')] };
    await sweepShareIndex();

    views.ann = { '/': 500 };
    await sweepShareIndex();
    expect(await held(id)).toEqual(['/a.txt']);
  });

  it('empties a share nobody is connected to, and leaves a share switched off alone', async () => {
    const store = getDataStore();
    const id = await share('Team', ['ann']);
    views.ann = { '/': [file('/a.txt')] };
    await sweepShareIndex();

    const record = await store.fileShares.get(id);
    if (!record) throw new Error('the share is gone');
    await store.fileShares.update(id, { ...record, enabled: false });
    await store.fileShares.deleteConnection(id, 'ann');
    await sweepShareIndex();
    expect(await held(id)).toEqual(['/a.txt']);

    await store.fileShares.update(id, { ...record, enabled: true });
    await sweepShareIndex();
    expect(await held(id)).toEqual([]);
  });

  it('indexes nothing without an embedding provider', async () => {
    const id = await share('Team', ['ann']);
    views.ann = { '/': [file('/a.txt')] };
    resolveEmbeddingProvider.mockResolvedValue(null);
    await sweepShareIndex();
    expect(await held(id)).toEqual([]);
    expect(fsListFolder).not.toHaveBeenCalled();
  });
});
