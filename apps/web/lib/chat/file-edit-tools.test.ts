/**
 * chat_outline_file and chat_edit_file hand the model the same edits the
 * person makes in the editor. The file's bytes and the store are
 * artifact-edit.ts's, mocked here: what is tested is what the model is
 * shown, what it is refused, and that an edit is marked as its own.
 */

jest.mock('./attachments', () => ({ findChatAttachment: jest.fn() }));
jest.mock('./artifact-access', () => ({ resolveArtifactAccess: jest.fn() }));
jest.mock('./artifact-comments', () => ({ listArtifactComments: jest.fn() }));
jest.mock('./artifact-edit', () => ({ editArtifact: jest.fn(), readArtifactOutline: jest.fn() }));
jest.mock('@renkei/settings', () => ({
  getOrgSettings: jest.fn(async () => ({ ok: false, err: { type: 'NONE' } })),
}));

import type { DocumentOutline } from '@renkei/document-edit/pure';
import { findChatAttachment } from './attachments';
import { resolveArtifactAccess } from './artifact-access';
import { listArtifactComments } from './artifact-comments';
import { editArtifact, readArtifactOutline } from './artifact-edit';
import { resourceCipher } from './content-crypto';
import { fileEditTools, outlineForModel } from './file-edit-tools';
import { createLocalToolSet, type LocalToolContext } from './local-tools';

const findMock = jest.mocked(findChatAttachment);
const accessMock = jest.mocked(resolveArtifactAccess);
const editMock = jest.mocked(editArtifact);
const outlineMock = jest.mocked(readArtifactOutline);
const commentsMock = jest.mocked(listArtifactComments);

const context = (extra: Partial<LocalToolContext> = {}): LocalToolContext => ({
  subject: 'auth0|alice',
  chatId: 'chat-1',
  cipher: resourceCipher({ id: '00000000-0000-4000-8000-00000000c1fe', key: Buffer.alloc(32, 7) }),
  spaceId: null,
  readOnly: false,
  ...extra,
});

const deck: DocumentOutline = {
  kind: 'slides',
  layouts: [{ id: 'l1', name: 'Title and Content' }],
  supports: ['move', 'setText', 'setNotes'],
  parts: [
    {
      id: '256',
      label: 'Intro',
      layout: 'l1',
      fields: [{ id: 'f0', role: 'title', text: 'Intro' }],
      notes: '',
      grid: null,
      editable: true,
    },
  ],
};

/* eslint-disable @typescript-eslint/consistent-type-assertions -- only the fields the tools read */
const access = (filename: string) =>
  ({ role: 'owner', row: { id: 'a1', filename } }) as unknown as NonNullable<
    Awaited<ReturnType<typeof resolveArtifactAccess>>
  >;
const found = (filename: string) => {
  findMock.mockResolvedValue({ id: 'a1', filename } as unknown as Awaited<
    ReturnType<typeof findChatAttachment>
  >);
  accessMock.mockResolvedValue(access(filename));
};
/* eslint-enable @typescript-eslint/consistent-type-assertions */

const call = async (name: string, input: Record<string, unknown>, extra = {}) => {
  const result = await createLocalToolSet(fileEditTools()).run(name, input, context(extra));
  return {
    failed: result.isError,
    text: result.content.map((c) => ('text' in c ? c.text : '')).join(''),
  };
};

beforeEach(() => {
  findMock.mockReset();
  accessMock.mockReset();
  editMock.mockReset();
  outlineMock.mockReset();
  commentsMock.mockReset();
  commentsMock.mockResolvedValue([]);
});

describe('what the model is shown of a file', () => {
  it('names every part and field by id, and leaves out what is empty', () => {
    expect(outlineForModel(deck).parts).toEqual([
      {
        id: '256',
        number: 1,
        label: 'Intro',
        layout: 'l1',
        fields: [{ id: 'f0', role: 'title', text: 'Intro' }],
      },
    ]);
  });

  it('cuts a long sheet short and says it goes on', () => {
    const rows = Array.from({ length: 80 }, (_, index) => [String(index)]);
    const shown = outlineForModel({
      kind: 'workbook',
      layouts: [],
      supports: ['setText'],
      parts: [
        {
          id: '1',
          label: 'Data',
          layout: null,
          fields: [],
          notes: null,
          grid: { columns: ['A'], firstRow: 1, rows, truncated: false },
          editable: true,
        },
      ],
    });
    expect(shown.parts[0].rows).toHaveLength(60);
    expect(shown.parts[0].more).toBeDefined();
  });
});

describe('chat_outline_file', () => {
  it('answers with the version and the parts', async () => {
    found('deck.pptx');
    outlineMock.mockResolvedValue({ ok: true, val: { version: 3, outline: deck } });
    const answer = await call('chat_outline_file', { filename: 'deck.pptx' });
    expect(answer.failed).toBe(false);
    expect(JSON.parse(answer.text)).toMatchObject({
      filename: 'deck.pptx',
      version: 3,
      kind: 'slides',
      operations: ['move', 'setText', 'setNotes'],
    });
  });

  it('brings the comments still open, each on its part', async () => {
    found('deck.pptx');
    outlineMock.mockResolvedValue({ ok: true, val: { version: 3, outline: deck } });
    const comment = {
      id: 'c1',
      partId: '256',
      anchor: 'Slide 1',
      body: 'Tighten the title',
      authorName: null,
      mine: true,
      resolved: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    commentsMock.mockResolvedValue([comment, { ...comment, id: 'c2', resolved: true }]);
    const answer = await call('chat_outline_file', { filename: 'deck.pptx' });
    expect(JSON.parse(answer.text).openComments).toEqual([
      { part: '256', by: 'the person', text: 'Tighten the title' },
    ]);
  });

  it('says so when the chat has no such file', async () => {
    findMock.mockResolvedValue(null);
    expect((await call('chat_outline_file', { filename: 'nope.pptx' })).failed).toBe(true);
    expect(outlineMock).not.toHaveBeenCalled();
  });
});

describe('chat_edit_file', () => {
  const ops = [{ op: 'setText', part: '256', field: 'f0', text: 'Welcome' }];

  it('makes the change as the assistant’s, against the version it read', async () => {
    found('deck.pptx');
    editMock.mockResolvedValue({
      ok: true,
      val: {
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- only the name is read
        row: { filename: 'deck.pptx' } as never,
        version: 4,
        outline: deck,
        summary: 'Edited slide 1',
        moved: {},
      },
    });
    const answer = await call('chat_edit_file', {
      filename: 'deck.pptx',
      version: 3,
      operations: ops,
    });
    expect(answer.failed).toBe(false);
    expect(JSON.parse(answer.text)).toMatchObject({ version: 4, changed: 'Edited slide 1' });
    expect(editMock).toHaveBeenCalledWith(
      expect.objectContaining({
        baseVersion: 3,
        ops,
        author: { subject: 'auth0|alice', kind: 'model' },
      })
    );
  });

  it('a file the person changed in between is read again, not overwritten', async () => {
    found('deck.pptx');
    editMock.mockResolvedValue({
      ok: false,
      err: { type: 'STALE', message: 'The file has changed since you opened it.' },
    });
    const answer = await call('chat_edit_file', {
      filename: 'deck.pptx',
      version: 2,
      operations: ops,
    });
    expect(answer.failed).toBe(true);
    expect(answer.text).toContain('chat_outline_file');
  });

  it('refuses in read-only mode, without a version, or with an operation no file takes', async () => {
    found('deck.pptx');
    const input = { filename: 'deck.pptx', version: 3, operations: ops };
    expect((await call('chat_edit_file', input, { readOnly: true })).failed).toBe(true);
    expect((await call('chat_edit_file', { ...input, version: undefined })).failed).toBe(true);
    expect(
      (await call('chat_edit_file', { ...input, operations: [{ op: 'explode' }] })).failed
    ).toBe(true);
    expect(editMock).not.toHaveBeenCalled();
  });

  it('sends a file that is not edited in place back to chat_write_file', async () => {
    found('notes.md');
    const answer = await call('chat_edit_file', {
      filename: 'notes.md',
      version: 1,
      operations: ops,
    });
    expect(answer.failed).toBe(true);
    expect(answer.text).toContain('chat_write_file');
    expect(editMock).not.toHaveBeenCalled();
  });
});
