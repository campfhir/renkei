/**
 * Who is shown a network share's file the index proposed: only someone
 * whose own account on the share can see the file, asked of the share.
 */

jest.mock('@renkei/fileshares-client', () => ({ fsStatEntry: jest.fn() }));
jest.mock('@renkei/knowledge', () => ({ SHARE_KNOWLEDGE_PROVIDER: 'fileshare' }));

import { createShareAccessVerifier, shareFileOf } from './share-knowledge';

const { fsStatEntry } = jest.requireMock<{ fsStatEntry: jest.Mock }>('@renkei/fileshares-client');

const SHARE = '7b0c1d6e-0000-4000-8000-000000000001';
const SUBJECTS: Record<string, string> = { 'ann@x.test': 'ann', 'bob@x.test': 'bob' };
const verifier = createShareAccessVerifier(async (email) => SUBJECTS[email] ?? null);

const ref = (path: string) => ({ provider: 'fileshare', refId: `${SHARE}:${path}` });

async function shown(email: string, paths: string[]): Promise<string[]> {
  const result = await verifier.verifyAccess(email, paths.map(ref));
  if (!result.ok) throw new Error('the verifier failed');
  return result.val.map((allowed) => allowed.refId.slice(SHARE.length + 1));
}

/** What each account sees on the share: a path it can stat, as a file or a folder. */
const SEES: Record<string, Record<string, 'file' | 'dir'>> = {
  ann: { '/a.txt': 'file', '/hr/pay.xlsx': 'file', '/hr': 'dir' },
  bob: { '/a.txt': 'file' },
};

beforeEach(() => {
  fsStatEntry.mockReset();
  fsStatEntry.mockImplementation(async (target: { subject: string }, path: string) => {
    const kind = SEES[target.subject]?.[path];
    return kind
      ? { ok: true, val: { kind, path } }
      : { ok: false, err: { kind: 'op', type: 'forbidden', message: undefined, status: 403 } };
  });
});

describe('a ref', () => {
  it('is the share’s id and the file’s path, and nothing else is one', () => {
    expect(shareFileOf(`${SHARE}:/plans/q1: draft.docx`)).toEqual({
      shareId: SHARE,
      path: '/plans/q1: draft.docx',
    });
    expect(shareFileOf('not-a-share:/a.txt')).toBeNull();
    expect(shareFileOf(`${SHARE}:a.txt`)).toBeNull();
    expect(shareFileOf(SHARE)).toBeNull();
  });
});

describe('createShareAccessVerifier', () => {
  it('shows a person the files their own account on the share can see', async () => {
    expect(await shown('ann@x.test', ['/a.txt', '/hr/pay.xlsx'])).toEqual([
      '/a.txt',
      '/hr/pay.xlsx',
    ]);
    expect(fsStatEntry).toHaveBeenCalledWith({ shareId: SHARE, subject: 'ann' }, '/a.txt');
  });

  it('denies a file the file server keeps from that account, though someone else listed it', async () => {
    expect(await shown('bob@x.test', ['/a.txt', '/hr/pay.xlsx'])).toEqual(['/a.txt']);
  });

  it('denies a folder, a file that is gone, and everything when the share does not answer', async () => {
    expect(await shown('ann@x.test', ['/hr', '/gone.txt'])).toEqual([]);
    fsStatEntry.mockResolvedValue({ ok: false, err: { kind: 'unreachable', message: 'down' } });
    expect(await shown('ann@x.test', ['/a.txt'])).toEqual([]);
  });

  it('keeps a # that is part of a file’s name', async () => {
    SEES.ann['/C# notes.txt'] = 'file';
    expect(await shown('ann@x.test', ['/C# notes.txt'])).toEqual(['/C# notes.txt']);
  });

  it('asks nothing for someone it cannot name, or for a ref that is not a share’s file', async () => {
    expect(await shown('nobody@x.test', ['/a.txt'])).toEqual([]);
    const result = await verifier.verifyAccess('ann@x.test', [
      { provider: 'fileshare', refId: 'junk' },
    ]);
    expect(result).toEqual({ ok: true, val: [] });
    expect(fsStatEntry).not.toHaveBeenCalled();
  });
});
