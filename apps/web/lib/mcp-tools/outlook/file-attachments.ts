/**
 * The files a send tool was asked to put on an email, fetched and made
 * ready: each as a sharing link or as a copy (file-refs.ts says which),
 * before anything is drafted. A file that cannot be read, put in OneDrive
 * or shared fails the whole call: an email that says "attached" does not
 * go out without it.
 *
 * Every Graph call here rides the person's own Microsoft grant, the one
 * the mail goes out on. A SharePoint file they reach only through an
 * organization account is refused by Graph and the refusal is passed on.
 */

import type { AuthedFetch } from '@renkei/delegate-client';
import { graphDownload, graphUploadViaSession } from '@renkei/connector-microsoft';
import type { MCPToolContext } from '../common';
import { graphPost, graphPutContent, rec, str } from '../graph/client';
import { resolveDriveItem, resolveMyDriveId, type DriveItemRef } from '../graph/resolve';
import {
  DEFAULT_SHARE_ACCESS,
  MAX_ATTACHED_BYTES,
  describeShareAccess,
  parseFileRefs,
  parseShareAccess,
  parseUploadTarget,
  planDelivery,
  type FileRef,
  type ShareAccess,
  type UploadTarget,
} from './file-refs';

/** Graph takes a drive file in one PUT up to here, and a message attachment in one POST up to less. */
const DRIVE_SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
export const MESSAGE_ATTACHMENT_INLINE_MAX = 3 * 1024 * 1024;

/** A file going on the email itself. `ref` is where it came from, so a rebuilt draft can fetch it again. */
export interface FileCopy {
  ref: string;
  name: string;
  contentType: string;
  bytes: Uint8Array;
}

/** A file going as a link to where it lives. */
export interface SharedLink {
  name: string;
  url: string;
}

export interface FileAttachments {
  ok: true;
  copies: FileCopy[];
  links: SharedLink[];
  /** Who can open the links and what they may do, in words; '' with no links. */
  shared: string;
  /** Something the model should pass on about how the files went, or ''. */
  note: string;
}

type Failed = { ok: false; error: string };

const megabytes = (bytes: number) => `${Math.ceil(bytes / 1_048_576)} MB`;
const TOO_LARGE =
  `A mail server refuses a message over ${megabytes(MAX_ATTACHED_BYTES)}, so nothing was ` +
  'drafted or sent. Share the files as links instead (leave attachAs out).';

const encodePath = (path: string) =>
  path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

// The chat's file store and toolset are loaded by the calls that need
// them, not by every module that registers the Outlook tools.
async function oneDriveState(context: MCPToolContext) {
  const { oneDriveStateFor } = await import('./onedrive-state');
  return oneDriveStateFor(context);
}

async function chatFile(
  context: MCPToolContext,
  file: Extract<FileRef, { kind: 'chat' }>
): Promise<FileCopy | Failed> {
  if (!context.subject) return { ok: false, error: `${file.ref}: no person to read it as.` };
  const { readChatFile } = await import('./chat-file');
  const read = await readChatFile(context.subject, file.fileId, MAX_ATTACHED_BYTES);
  if (!read.ok) return { ok: false, error: `${file.ref}: ${read.error}` };
  return { ref: file.ref, name: read.name, contentType: read.contentType, bytes: read.bytes };
}

async function driveItem(
  context: MCPToolContext,
  auth: AuthedFetch,
  file: Exclude<FileRef, { kind: 'chat' }>
): Promise<DriveItemRef | Failed> {
  let resolved: Awaited<ReturnType<typeof resolveDriveItem>>;
  if ('link' in file) {
    resolved = await resolveDriveItem(context, auth, { itemUrl: file.link });
  } else {
    const mine = await resolveMyDriveId(context, auth);
    if (!mine.ok) return { ok: false, error: `${file.ref}: ${mine.error}` };
    resolved = await resolveDriveItem(context, auth, { path: file.path }, mine.driveId);
  }
  if (!resolved.ok) return { ok: false, error: `${file.ref}: ${resolved.error}` };
  if (resolved.item.isFolder) {
    return { ok: false, error: `${file.ref} is a folder. Name the file to send.` };
  }
  return resolved.item;
}

async function driveCopy(
  context: MCPToolContext,
  auth: AuthedFetch,
  file: Exclude<FileRef, { kind: 'chat' }>
): Promise<FileCopy | Failed> {
  const item = await driveItem(context, auth, file);
  if ('ok' in item) return item;
  const content = await graphDownload(auth, item.driveId, item.itemId, {
    lane: 'interactive',
    maxBytes: MAX_ATTACHED_BYTES,
  });
  if (!content.ok) {
    return content.err.type === 'CONTENT_TOO_LARGE'
      ? { ok: false, error: `${item.name} is over ${megabytes(MAX_ATTACHED_BYTES)}. ${TOO_LARGE}` }
      : { ok: false, error: `${item.name} could not be downloaded.` };
  }
  return {
    ref: file.ref,
    name: item.name,
    contentType:
      str(rec(content.val.item.file).mimeType) ||
      content.val.contentType ||
      'application/octet-stream',
    bytes: content.val.bytes,
  };
}

/** A file in a drive, as sharing it needs it. */
type SharedItem = Pick<DriveItemRef, 'driveId' | 'itemId' | 'name' | 'webUrl'>;

/** Put a chat's file where it is shared from; the name is kept, and a taken one gets a number. */
async function upload(
  context: MCPToolContext,
  auth: AuthedFetch,
  file: FileCopy,
  target: UploadTarget
): Promise<SharedItem | Failed> {
  let address: string;
  if (target.kind === 'onedrive') {
    address = `/me/drive/root:/${encodePath(`${target.folder}/${file.name}`)}:`;
  } else {
    const folder = await resolveDriveItem(context, auth, { itemUrl: target.link });
    if (!folder.ok) return { ok: false, error: `uploadTo: ${folder.error}` };
    if (!folder.item.isFolder) {
      return { ok: false, error: 'uploadTo names a file. Give the link of a SharePoint folder.' };
    }
    address = `/drives/${folder.item.driveId}/items/${folder.item.itemId}:/${encodeURIComponent(file.name)}:`;
  }
  let created: Record<string, unknown>;
  if (file.bytes.byteLength <= DRIVE_SIMPLE_UPLOAD_MAX) {
    const put = await graphPutContent(
      context,
      auth,
      `${address}/content?@microsoft.graph.conflictBehavior=rename`,
      file.bytes,
      file.contentType
    );
    if (!put.ok) return { ok: false, error: `${file.name} could not be uploaded: ${put.error}` };
    created = put.body;
  } else {
    const session = await graphUploadViaSession(
      auth,
      `${address}/createUploadSession`,
      { item: { '@microsoft.graph.conflictBehavior': 'rename', name: file.name } },
      file.bytes,
      { lane: 'interactive' }
    );
    if (!session.ok) {
      return {
        ok: false,
        error: `${file.name} could not be uploaded: ${str(rec(session.err).message) || 'the upload did not finish'}`,
      };
    }
    created = session.val;
  }
  const driveId = str(rec(created.parentReference).driveId);
  const itemId = str(created.id);
  if (!driveId || !itemId) {
    return { ok: false, error: `${file.name} was uploaded, but Graph did not say where.` };
  }
  return { driveId, itemId, name: str(created.name) || file.name, webUrl: str(created.webUrl) };
}

/**
 * A link to the file for the people `access` names. The organization and
 * "anyone" get a sharing link; named people are given access to the file
 * itself, with no invitation sent (the email is the invitation), and the
 * link is the file's own address.
 */
async function share(
  context: MCPToolContext,
  auth: AuthedFetch,
  item: SharedItem,
  access: ShareAccess
): Promise<SharedLink | Failed> {
  const address = `/drives/${item.driveId}/items/${item.itemId}`;
  if (access.who === 'people') {
    const invited = await graphPost(context, auth, `${address}/invite`, {
      recipients: access.people.map((email) => ({ email })),
      roles: [access.can === 'edit' ? 'write' : 'read'],
      requireSignIn: true,
      sendInvitation: false,
    });
    if (!invited.ok) {
      return { ok: false, error: `${item.name} could not be shared: ${invited.error}` };
    }
    return item.webUrl
      ? { name: item.name, url: item.webUrl }
      : { ok: false, error: `${item.name} was shared, but Graph gave no link to it.` };
  }
  const created = await graphPost(context, auth, `${address}/createLink`, {
    type: access.can,
    scope: access.who === 'anyone' ? 'anonymous' : 'organization',
  });
  if (!created.ok) {
    return { ok: false, error: `${item.name} could not be shared: ${created.error}` };
  }
  const url = str(rec(created.body.link).webUrl);
  return url ? { name: item.name, url } : { ok: false, error: `${item.name} got no sharing link.` };
}

/** Attach one copy to a draft: in one call while it is small, else in pieces. */
export async function attachCopyToDraft(
  context: MCPToolContext,
  auth: AuthedFetch,
  draftId: string,
  file: FileCopy
): Promise<{ ok: true } | Failed> {
  const attachments = `/me/messages/${encodeURIComponent(draftId)}/attachments`;
  if (file.bytes.byteLength <= MESSAGE_ATTACHMENT_INLINE_MAX) {
    const posted = await graphPost(context, auth, attachments, inlineAttachment(file));
    return posted.ok ? { ok: true } : { ok: false, error: posted.error };
  }
  const uploaded = await graphUploadViaSession(
    auth,
    `${attachments}/createUploadSession`,
    {
      AttachmentItem: {
        attachmentType: 'file',
        name: file.name,
        size: file.bytes.byteLength,
        contentType: file.contentType,
      },
    },
    file.bytes,
    { lane: 'interactive' }
  );
  return uploaded.ok
    ? { ok: true }
    : { ok: false, error: str(rec(uploaded.err).message) || `${file.name} could not be attached.` };
}

/** A copy as Graph takes it inside a message. */
export function inlineAttachment(file: FileCopy): Record<string, unknown> {
  return {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: file.name,
    contentType: file.contentType,
    contentBytes: Buffer.from(file.bytes).toString('base64'),
  };
}

export async function fileAttachments(
  context: MCPToolContext,
  auth: AuthedFetch,
  input: {
    refs: unknown;
    attachAs?: unknown;
    uploadTo?: unknown;
    shareAccess?: unknown;
    /** The people the email is addressed to, as far as the call names them. */
    recipients?: readonly string[];
  }
): Promise<FileAttachments | Failed> {
  const found: FileAttachments = { ok: true, copies: [], links: [], shared: '', note: '' };
  const parsed = parseFileRefs(input.refs);
  if (!parsed.ok) return parsed;
  if (parsed.files.length === 0) return found;
  const target = parseUploadTarget(str(input.uploadTo));
  if (!target.ok) return target;
  const asked = input.attachAs === 'copy' || input.attachAs === 'link' ? input.attachAs : null;
  const needsOneDrive = parsed.files.some(
    (file) =>
      file.kind === 'onedrive' || (file.kind === 'chat' && target.target.kind === 'onedrive')
  );
  const delivery = planDelivery({
    asked,
    needsOneDrive,
    oneDrive: asked === 'copy' || !needsOneDrive ? 'on' : await oneDriveState(context),
  });
  if (!delivery.ok) return delivery;
  found.note = delivery.note;
  const sharing = parseShareAccess(input.shareAccess, input.recipients ?? []);
  if (!sharing.ok) return sharing;
  const access = delivery.as === 'link' ? sharing.access : DEFAULT_SHARE_ACCESS;
  if (delivery.as === 'link') found.shared = describeShareAccess(access);

  let copied = 0;
  for (const file of parsed.files) {
    if (delivery.as === 'link' && file.kind !== 'chat') {
      const item = await driveItem(context, auth, file);
      if ('ok' in item) return item;
      const link = await share(context, auth, item, access);
      if ('ok' in link) return link;
      found.links.push(link);
      continue;
    }
    const copy =
      file.kind === 'chat' ? await chatFile(context, file) : await driveCopy(context, auth, file);
    if ('ok' in copy) return copy;
    if (delivery.as === 'link') {
      const item = await upload(context, auth, copy, target.target);
      if ('ok' in item) return item;
      const link = await share(context, auth, item, access);
      if ('ok' in link) return link;
      found.links.push(link);
      continue;
    }
    copied += copy.bytes.byteLength;
    if (copied > MAX_ATTACHED_BYTES) return { ok: false, error: TOO_LARGE };
    found.copies.push(copy);
  }
  return found;
}
