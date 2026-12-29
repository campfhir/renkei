/**
 * Comments on a file: the words are sealed under the file's key on the
 * way in and opened on the way out, the viewer's own carry no name, and
 * who may take one back depends on whose file it is. The rows are the
 * store's (its scenarios hold those); a fake answers here.
 */

import { registerDataStore, resetDataStore, type ArtifactCommentRecord } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import type { ArtifactAccess } from './artifact-access';
import {
  MAX_COMMENT_CHARS,
  addArtifactComment,
  deleteArtifactComment,
  listArtifactComments,
} from './artifact-comments';
import { resourceCipher } from './content-crypto';

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});
/* eslint-disable @typescript-eslint/consistent-type-assertions -- only the fields comments read */
const access = (role: 'owner' | 'read') =>
  ({ role, cipher, row: { id: 'a1', filename: 'deck.pptx' } }) as unknown as ArtifactAccess;
/* eslint-enable @typescript-eslint/consistent-type-assertions */

afterEach(() => resetDataStore());

describe('adding a comment', () => {
  it('seals the words under the file’s key and trims them', async () => {
    const added: { body: string; partId: string | null; anchor: string }[] = [];
    registerDataStore(
      fakeDataStore({
        artifacts: {
          addComment: async (input) => {
            added.push(input);
            return { ...input, id: 'c1', resolvedAt: null, createdAt: new Date(0) };
          },
        },
      })
    );
    const result = await addArtifactComment({
      access: access('read'),
      authorSubject: 'bob',
      partId: '256',
      anchor: ' Slide 1 ',
      body: '  Tighten the title  ',
    });
    expect(result.ok && result.val.id).toBe('c1');
    expect(added[0].body).not.toContain('Tighten');
    expect(cipher.open(added[0].body)).toBe('Tighten the title');
    expect(added[0]).toMatchObject({ partId: '256', anchor: 'Slide 1' });
  });

  it('refuses one that says nothing, or too much', async () => {
    registerDataStore(fakeDataStore());
    for (const body of ['   ', 'x'.repeat(MAX_COMMENT_CHARS + 1)]) {
      const result = await addArtifactComment({
        access: access('owner'),
        authorSubject: 'ann',
        partId: null,
        anchor: 'The file',
        body,
      });
      expect(result.ok).toBe(false);
    }
  });
});

describe('listing comments', () => {
  it('opens the words, names everyone but the viewer, and says which are settled', async () => {
    const sealed = (text: string) => {
      const result = cipher.seal(text);
      if (!result.ok) throw new Error('no key');
      return result.val;
    };
    const row = (id: string, authorSubject: string, body: string, resolvedAt: Date | null) =>
      ({
        id,
        artifactId: 'a1',
        partId: '256',
        anchor: 'Slide 1',
        authorSubject,
        body: sealed(body),
        resolvedAt,
        createdAt: new Date(0),
      }) satisfies ArtifactCommentRecord;
    registerDataStore(
      fakeDataStore({
        artifacts: {
          listComments: async () => [
            row('c1', 'ann', 'Mine', null),
            row('c2', 'bob', 'Theirs', new Date(1)),
          ],
        },
        identities: {
          // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- only the name is read
          listBySubjects: async () => [{ subject: 'bob', displayName: 'Bob Stone' }] as never,
        },
      })
    );
    const comments = await listArtifactComments('ann', access('owner'));
    expect(comments.map((c) => [c.body, c.authorName, c.mine, c.resolved])).toEqual([
      ['Mine', null, true, false],
      ['Theirs', 'Bob Stone', false, true],
    ]);
  });
});

describe('taking a comment back', () => {
  const asked: { authorSubject?: string }[] = [];
  beforeEach(() => {
    asked.length = 0;
    registerDataStore(
      fakeDataStore({
        artifacts: {
          deleteComment: async (input) => {
            asked.push(input);
            return true;
          },
        },
      })
    );
  });

  it('someone the file is shared with takes back only their own', async () => {
    await deleteArtifactComment({ access: access('read'), subject: 'bob', id: 'c1' });
    expect(asked[0].authorSubject).toBe('bob');
  });

  it('the owner takes back anyone’s', async () => {
    await deleteArtifactComment({ access: access('owner'), subject: 'ann', id: 'c1' });
    expect(asked[0].authorSubject).toBeUndefined();
  });
});
