/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The files a send tool was asked for, made ready (file-attachments.ts):
 * shared from where they live, put in OneDrive or SharePoint first when
 * they are a chat's, or read as copies; and what stops the email.
 */

import type { AuthedFetch } from '@renkei/delegate-client';
import type { MCPToolContext } from '../common';

const graphDownload = jest.fn();
const graphUploadViaSession = jest.fn();
jest.mock('@renkei/connector-microsoft', () => ({
  graphDownload: (...args: unknown[]) => graphDownload(...args),
  graphUploadViaSession: (...args: unknown[]) => graphUploadViaSession(...args),
}));
const graphPost = jest.fn();
const graphPutContent = jest.fn();
jest.mock('../graph/client', () => ({
  graphPost: (...args: unknown[]) => graphPost(...args),
  graphPutContent: (...args: unknown[]) => graphPutContent(...args),
  str: (value: unknown) => (typeof value === 'string' ? value : ''),
  rec: (value: unknown) => (typeof value === 'object' && value !== null ? value : {}),
}));
const resolveDriveItem = jest.fn();
jest.mock('../graph/resolve', () => ({
  resolveDriveItem: (...args: unknown[]) => resolveDriveItem(...args),
  resolveMyDriveId: async () => ({ ok: true, driveId: 'drive-me' }),
}));
const readChatFile = jest.fn();
jest.mock('./chat-file', () => ({ readChatFile: (...args: unknown[]) => readChatFile(...args) }));
const oneDriveStateFor = jest.fn();
jest.mock('./onedrive-state', () => ({ oneDriveStateFor: () => oneDriveStateFor() }));

import { attachCopyToDraft, fileAttachments } from './file-attachments';
import { OFFER_ONEDRIVE_TEXT } from './file-refs';

const context = { subject: 'subject-1' } as MCPToolContext;
const auth = jest.fn() as unknown as AuthedFetch;
const CHAT_REF = 'chat:1b4e28ba-2fa1-11d2-883f-0016d3cca427';
const PDF = new Uint8Array([37, 80, 68, 70]);

const item = (name: string, isFolder = false) => ({
  ok: true,
  item: {
    driveId: 'drive-1',
    itemId: `item-${name}`,
    name,
    webUrl: `https://drive/${name}`,
    isFolder,
    parentItemId: '',
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  oneDriveStateFor.mockResolvedValue('on');
  readChatFile.mockResolvedValue({
    ok: true,
    name: 'q3.pdf',
    contentType: 'application/pdf',
    sizeBytes: PDF.byteLength,
    bytes: PDF,
  });
  resolveDriveItem.mockImplementation(async (_c, _a, selector: { path?: string }) =>
    item(selector.path?.split('/').pop() ?? 'linked.docx')
  );
  graphPost.mockResolvedValue({ ok: true, body: { link: { webUrl: 'https://share/link' } } });
  graphPutContent.mockResolvedValue({
    ok: true,
    body: { id: 'item-new', name: 'q3.pdf', parentReference: { driveId: 'drive-me' } },
  });
  graphDownload.mockResolvedValue({
    ok: true,
    val: { bytes: PDF, contentType: 'application/pdf', item: { file: {} } },
  });
});

const files = (refs: string[], more: Record<string, unknown> = {}) =>
  fileAttachments(context, auth, { refs, ...more });

describe('fileAttachments', () => {
  it('is nothing, and asks nothing, when no file is named', async () => {
    expect(await files([])).toEqual({ ok: true, copies: [], links: [], shared: '', note: '' });
    expect(oneDriveStateFor).not.toHaveBeenCalled();
  });

  it('shares a OneDrive file from where it lives, for the organization to read', async () => {
    const result = await files(['onedrive:Reports/q3.pdf']);
    expect(result).toEqual({
      ok: true,
      copies: [],
      links: [{ name: 'q3.pdf', url: 'https://share/link' }],
      shared: 'everyone in the organization can view',
      note: '',
    });
    expect(resolveDriveItem.mock.calls[0]?.slice(2)).toEqual([
      { path: 'Reports/q3.pdf' },
      'drive-me',
    ]);
    expect(graphPost.mock.calls[0]?.slice(2)).toEqual([
      '/drives/drive-1/items/item-q3.pdf/createLink',
      { type: 'view', scope: 'organization' },
    ]);
    expect(graphDownload).not.toHaveBeenCalled();
  });

  it('gives the people named access to the file itself, with no invitation of its own', async () => {
    const result = await files(['onedrive:Reports/q3.pdf'], {
      shareAccess: { with: 'people', can: 'edit' },
      recipients: ['lee@example.com'],
    });
    expect(graphPost.mock.calls[0]?.slice(2)).toEqual([
      '/drives/drive-1/items/item-q3.pdf/invite',
      {
        recipients: [{ email: 'lee@example.com' }],
        roles: ['write'],
        requireSignIn: true,
        sendInvitation: false,
      },
    ]);
    expect(result).toMatchObject({
      links: [{ name: 'q3.pdf', url: 'https://drive/q3.pdf' }],
      shared: 'lee@example.com can edit',
    });
  });

  it('makes a link for anyone when asked', async () => {
    await files(['onedrive:Reports/q3.pdf'], { shareAccess: { with: 'anyone' } });
    expect(graphPost.mock.calls[0]?.[3]).toEqual({ type: 'view', scope: 'anonymous' });
  });

  it('reads and shares nothing when "people" names nobody', async () => {
    const result = await files(['onedrive:Reports/q3.pdf'], { shareAccess: { with: 'people' } });
    expect(result).toMatchObject({ ok: false });
    expect(graphPost).not.toHaveBeenCalled();
  });

  it('puts a chat’s file in the person’s OneDrive, then shares it', async () => {
    const result = await files([CHAT_REF]);
    expect(graphPutContent.mock.calls[0]?.[2]).toBe(
      '/me/drive/root:/Email%20attachments/q3.pdf:/content?@microsoft.graph.conflictBehavior=rename'
    );
    expect(graphPost.mock.calls[0]?.[2]).toBe('/drives/drive-me/items/item-new/createLink');
    expect(result).toMatchObject({ links: [{ name: 'q3.pdf', url: 'https://share/link' }] });
  });

  it('puts it in the SharePoint folder named instead, without asking after OneDrive', async () => {
    resolveDriveItem.mockResolvedValue(item('Docs', true));
    await files([CHAT_REF], {
      uploadTo: 'sharepoint:https://contoso.sharepoint.com/sites/hr/Docs',
    });
    expect(graphPutContent.mock.calls[0]?.[2]).toBe(
      '/drives/drive-1/items/item-Docs:/q3.pdf:/content?@microsoft.graph.conflictBehavior=rename'
    );
    expect(oneDriveStateFor).not.toHaveBeenCalled();
  });

  it('uploads a large file in pieces', async () => {
    const big = new Uint8Array(5 * 1024 * 1024);
    readChatFile.mockResolvedValue({
      ok: true,
      name: 'big.pdf',
      contentType: 'application/pdf',
      sizeBytes: big.byteLength,
      bytes: big,
    });
    graphUploadViaSession.mockResolvedValue({
      ok: true,
      val: { id: 'item-big', name: 'big.pdf', parentReference: { driveId: 'drive-me' } },
    });
    const result = await files([CHAT_REF]);
    expect(graphPutContent).not.toHaveBeenCalled();
    expect(graphUploadViaSession.mock.calls[0]?.[1]).toBe(
      '/me/drive/root:/Email%20attachments/big.pdf:/createUploadSession'
    );
    expect(result).toMatchObject({ links: [{ name: 'big.pdf' }] });
  });

  it('reads copies, uploading and sharing nothing, when the person asked for copies', async () => {
    const result = await files([CHAT_REF, 'onedrive:Reports/q3.pdf'], { attachAs: 'copy' });
    expect(result).toMatchObject({
      links: [],
      copies: [
        { ref: CHAT_REF, name: 'q3.pdf', contentType: 'application/pdf' },
        { ref: 'onedrive:Reports/q3.pdf', name: 'q3.pdf' },
      ],
    });
    expect(graphPutContent).not.toHaveBeenCalled();
    expect(graphPost).not.toHaveBeenCalled();
    expect(oneDriveStateFor).not.toHaveBeenCalled();
  });

  it('asks for OneDrive to be offered when it is switched off in the chat, reading nothing', async () => {
    oneDriveStateFor.mockResolvedValue('off');
    expect(await files([CHAT_REF])).toEqual({ ok: false, error: OFFER_ONEDRIVE_TEXT });
    expect(readChatFile).not.toHaveBeenCalled();
  });

  it('attaches copies, and says why, when the person has no OneDrive', async () => {
    oneDriveStateFor.mockResolvedValue('none');
    const result = await files([CHAT_REF]);
    expect(result).toMatchObject({ ok: true, links: [], copies: [{ name: 'q3.pdf' }] });
    expect(result.ok && result.note).toContain('no OneDrive');
  });

  it('refuses copies that together are more than a mail server takes', async () => {
    const half = new Uint8Array(13 * 1024 * 1024);
    graphDownload.mockResolvedValue({ ok: true, val: { bytes: half, contentType: '', item: {} } });
    const result = await files(['onedrive:a.pdf', 'onedrive:b.pdf'], { attachAs: 'copy' });
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toContain('25 MB');
  });

  it('stops at a file that cannot be read, shared or found', async () => {
    readChatFile.mockResolvedValue({ ok: false, error: 'it is not a file this person can read.' });
    expect(await files([CHAT_REF])).toMatchObject({ ok: false });

    graphPost.mockResolvedValue({ ok: false, error: 'Forbidden' });
    const unshared = await files(['onedrive:Reports/q3.pdf']);
    expect(!unshared.ok && unshared.error).toContain('could not be shared');

    resolveDriveItem.mockResolvedValue(item('Reports', true));
    const folder = await files(['onedrive:Reports']);
    expect(!folder.ok && folder.error).toContain('is a folder');
  });
});

describe('attachCopyToDraft', () => {
  const copy = { ref: CHAT_REF, name: 'q3.pdf', contentType: 'application/pdf', bytes: PDF };

  it('posts a small file whole', async () => {
    graphPost.mockResolvedValue({ ok: true, body: {} });
    expect(await attachCopyToDraft(context, auth, 'draft 1', copy)).toEqual({ ok: true });
    expect(graphPost.mock.calls[0]?.slice(2)).toEqual([
      '/me/messages/draft%201/attachments',
      {
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'q3.pdf',
        contentType: 'application/pdf',
        contentBytes: 'JVBERg==',
      },
    ]);
  });

  it('sends one over 3 MB in pieces', async () => {
    graphUploadViaSession.mockResolvedValue({ ok: true, val: {} });
    const bytes = new Uint8Array(3 * 1024 * 1024 + 1);
    await attachCopyToDraft(context, auth, 'draft-1', { ...copy, bytes });
    expect(graphPost).not.toHaveBeenCalled();
    expect(graphUploadViaSession.mock.calls[0]?.slice(1, 3)).toEqual([
      '/me/messages/draft-1/attachments/createUploadSession',
      {
        AttachmentItem: {
          attachmentType: 'file',
          name: 'q3.pdf',
          size: bytes.byteLength,
          contentType: 'application/pdf',
        },
      },
    ]);
  });
});
