/**
 * code_add_chat_file: only a file of this chat or its project, only to a
 * path inside the checkout, and what it starts is a transfer into the
 * chat's own checkout that tells the chat when it ends.
 */

jest.mock('@/lib/chat/attachments', () => ({ getAttachment: jest.fn() }));
jest.mock('@/lib/chat/projects', () => ({ getProjectRow: jest.fn() }));
jest.mock('@/lib/transfers/transfers', () => ({ startWorkspaceTransfer: jest.fn() }));
jest.mock('@/lib/log-actor', () => ({
  whoIs: jest.fn(async (subject: string) => ({ subject, actor: subject })),
}));

import { registerDataStore, resetDataStore } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import type { LocalToolContext } from '@/lib/chat/local-tools';
import { unavailableCipher } from '@/lib/chat/content-crypto';
import { transferTools } from './transfer-tools';

const { getAttachment } = jest.requireMock<{ getAttachment: jest.Mock }>('@/lib/chat/attachments');
const { getProjectRow } = jest.requireMock<{ getProjectRow: jest.Mock }>('@/lib/chat/projects');
const { startWorkspaceTransfer } = jest.requireMock<{ startWorkspaceTransfer: jest.Mock }>(
  '@/lib/transfers/transfers'
);

const FILE = '00000000-0000-4000-8000-000000000001';
const PROJECT = '00000000-0000-4000-8000-000000000002';
const context: LocalToolContext = {
  subject: 'ann',
  chatId: 'chat-1',
  projectId: PROJECT,
  cipher: unavailableCipher('no-key'),
  readOnly: false,
};
const tool = () => transferTools({ ref: { id: 'ws-1' } })[0];
const text = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((block) => block.text ?? '').join('');

beforeEach(() => {
  jest.clearAllMocks();
  // The project holds no files: only the chat's own is the tool's to put.
  registerDataStore(fakeDataStore({ artifacts: { getForProject: async () => null } }));
  getProjectRow.mockResolvedValue({ id: PROJECT, name: 'Billing API' });
  getAttachment.mockResolvedValue({
    id: FILE,
    chatId: 'chat-1',
    filename: 'scan.tiff',
    sizeBytes: 3 * 1_073_741_824,
  });
  startWorkspaceTransfer.mockResolvedValue({ ok: true, val: { id: 't1' } });
});
afterEach(() => resetDataStore());

describe('code_add_chat_file', () => {
  it('starts a transfer into the chat’s checkout and answers at once', async () => {
    const result = await tool().execute({ attachmentId: FILE, path: 'data/scan.tiff' }, context);
    expect(startWorkspaceTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'ann' }),
      {
        artifactId: FILE,
        projectId: PROJECT,
        projectName: 'Billing API',
        workspaceId: 'ws-1',
        path: 'data/scan.tiff',
        chatId: 'chat-1',
      }
    );
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('Started putting "scan.tiff" (3 GB) at data/scan.tiff');
  });

  it('refuses a file of another chat that the project does not hold', async () => {
    getAttachment.mockResolvedValue({ id: FILE, chatId: 'chat-2', filename: 'x', sizeBytes: 1 });
    const result = await tool().execute({ attachmentId: FILE, path: 'x' }, context);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe('No such attachment in this chat or its project.');
    expect(startWorkspaceTransfer).not.toHaveBeenCalled();
  });

  it('refuses a path that leaves the checkout or goes under .git', async () => {
    for (const path of ['../scan.tiff', '.git/config']) {
      const result = await tool().execute({ attachmentId: FILE, path }, context);
      expect(result.isError).toBe(true);
    }
    expect(startWorkspaceTransfer).not.toHaveBeenCalled();
  });

  it('starts nothing in read-only mode, and says why a transfer was refused', async () => {
    const readOnly = await tool().execute(
      { attachmentId: FILE, path: 'a' },
      { ...context, readOnly: true }
    );
    expect(text(readOnly)).toBe('The organization is in read-only mode.');
    startWorkspaceTransfer.mockResolvedValue({
      ok: false,
      refusal: { status: 409, code: 'locked', message: 'The file cannot be opened right now.' },
    });
    const refused = await tool().execute({ attachmentId: FILE, path: 'a' }, context);
    expect(refused.isError).toBe(true);
    expect(text(refused)).toBe('The file cannot be opened right now.');
  });
});
