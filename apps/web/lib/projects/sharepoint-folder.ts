/**
 * A project's SharePoint folder, through Microsoft Graph: browsing to
 * one, reading what it is, putting a file in it and reading a file's
 * text back. Every call goes out as the person acting, on their own
 * Microsoft sign-in when it carries SharePoint, else on an organization
 * account open to them (lib/organization-accounts): what they see and
 * may write is SharePoint's to decide, never widened here.
 *
 * The addresses and what a listing's rows mean are sharepoint.ts's.
 */

import type { ProjectFolder } from '@renkei/db';
import {
  graphDownload,
  graphFetch,
  graphRequest,
  graphUploadViaSession,
} from '@renkei/connector-microsoft';
import { grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { extractText } from '@renkei/document-text';
import { asRecord, isRecord, isString } from '@renkei/guards';
import { MICROSOFT } from '@renkei/provider-grants';
import { connectionFor, readsOnly } from '@/lib/organization-accounts/connection';
import type { Read } from './requests';
import {
  folderItemPath,
  folderPathOf,
  optionsOf,
  questionPath,
  uploadItemPath,
  type FolderOption,
  type FolderQuestion,
} from './sharepoint';

/** Graph takes a file whole up to this size; a larger one goes up in pieces. */
const SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120_000;

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

/**
 * The Microsoft account a person's work on a project's SharePoint goes
 * out on, or the sentence that says why there is none. `changes` asks
 * for one that may write: an organization account kept to reading is
 * not one.
 */
export async function sharePointAccount(
  subject: string,
  changes: boolean
): Promise<{ accountId: string } | string> {
  const connection = await connectionFor('sharepoint', { subject });
  if (!connection)
    return 'SharePoint is not connected for you. Connect Microsoft on the Connectors page, or ask an admin for the organization’s SharePoint account.';
  if (changes && readsOnly(connection))
    return 'The organization’s SharePoint account open to you only reads. Connect Microsoft yourself, or ask an admin to let that account make changes.';
  return { accountId: connection.row.provider_account_id };
}

/** The same, as the fetcher Graph is called with. */
export async function sharePointFor(
  subject: string,
  changes: boolean
): Promise<AuthedFetch | string> {
  const account = await sharePointAccount(subject, changes);
  return isString(account)
    ? account
    : grantFetch({ provider: MICROSOFT, accountId: account.accountId });
}

/** Graph's no, in words a person can act on. */
function graphRefusal(cause: unknown): string {
  if (cause === 401 || cause === 403)
    return 'SharePoint did not let you in there. You may not have access to it.';
  if (cause === 404) return 'SharePoint has nothing there. It may have been moved or deleted.';
  if (cause === 423) return 'SharePoint has that locked by someone else just now.';
  if (cause === 507) return 'That SharePoint library is out of space.';
  return 'SharePoint could not be reached just now. Try again shortly.';
}

async function graphRecord(
  auth: AuthedFetch,
  path: string
): Promise<Read<Record<string, unknown>>> {
  const result = await graphRequest(auth, path, { lane: 'interactive' });
  if (!result.ok) return refuse(graphRefusal(result.err.cause));
  return { ok: true, value: asRecord(result.val) };
}

/** The sites, libraries or folders the picker asked for, as the person may see them. */
export async function folderOptions(
  auth: AuthedFetch,
  question: FolderQuestion
): Promise<Read<FolderOption[]>> {
  const listing = await graphRecord(auth, questionPath(question));
  if (!listing.ok) return listing;
  const rows = Array.isArray(listing.value.value) ? listing.value.value : [];
  return { ok: true, value: optionsOf(question, rows) };
}

/**
 * The folder a project manager chose, as SharePoint has it: that it is
 * a folder they can open, and the names to show for it. The site's name
 * is a courtesy; a library whose site cannot be read is still chosen.
 */
export async function describeFolder(
  auth: AuthedFetch,
  driveId: string,
  folderId: string | null
): Promise<Read<ProjectFolder>> {
  const [item, drive] = await Promise.all([
    graphRecord(
      auth,
      `${folderItemPath(driveId, folderId)}?$select=id,name,webUrl,folder,root,parentReference`
    ),
    graphRecord(auth, `/drives/${encodeURIComponent(driveId)}?$select=name,sharePointIds`),
  ]);
  if (!item.ok) return item;
  if (!drive.ok) return drive;
  if (!isString(item.value.id) || !isRecord(item.value.folder))
    return refuse('That is not a folder.');
  const siteId = asRecord(drive.value.sharePointIds).siteId;
  const site = isString(siteId)
    ? await graphRecord(auth, `/sites/${encodeURIComponent(siteId)}?$select=displayName`)
    : null;
  const siteName = site?.ok ? site.value.displayName : null;
  return {
    ok: true,
    value: {
      driveId,
      folderId: item.value.id,
      siteName: isString(siteName) && siteName ? siteName : 'SharePoint',
      libraryName: isString(drive.value.name) ? drive.value.name : 'Documents',
      folderPath: folderPathOf(item.value),
      webUrl: isString(item.value.webUrl) ? item.value.webUrl : '',
    },
  };
}

/** A file as SharePoint took it. */
export interface UploadedFile {
  itemId: string;
  /** Its name there: SharePoint renames a file whose name was taken. */
  filename: string;
  sizeBytes: number;
  webUrl: string;
}

/** Put a file in the folder under its name, beside any file of that name already there. */
export async function uploadToFolder(
  auth: AuthedFetch,
  folder: Pick<ProjectFolder, 'driveId' | 'folderId'>,
  file: { filename: string; contentType: string; bytes: Uint8Array }
): Promise<Read<UploadedFile>> {
  const item = uploadItemPath(folder.driveId, folder.folderId, file.filename);
  let uploaded: Record<string, unknown>;
  if (file.bytes.byteLength <= SIMPLE_UPLOAD_MAX_BYTES) {
    // A view of its own: a Uint8Array handed to fetch sends its whole backing buffer.
    const body = new Uint8Array(file.bytes.byteLength);
    body.set(file.bytes);
    let response: Response;
    try {
      response = await graphFetch(
        auth,
        `${item}/content?@microsoft.graph.conflictBehavior=rename`,
        {
          method: 'PUT',
          headers: { 'Content-Type': file.contentType },
          body,
          lane: 'interactive',
          timeoutMs: UPLOAD_TIMEOUT_MS,
        }
      );
    } catch {
      return refuse(graphRefusal(null));
    }
    if (!response.ok) return refuse(graphRefusal(response.status));
    uploaded = asRecord(await response.json().catch(() => null));
  } else {
    const session = await graphUploadViaSession(
      auth,
      `${item}/createUploadSession`,
      { item: { '@microsoft.graph.conflictBehavior': 'rename', name: file.filename } },
      file.bytes,
      { lane: 'interactive' }
    );
    if (!session.ok) return refuse(graphRefusal(session.err.cause));
    uploaded = session.val;
  }
  if (!isString(uploaded.id))
    return refuse('SharePoint took the file but did not say where it put it.');
  return {
    ok: true,
    value: {
      itemId: uploaded.id,
      filename: isString(uploaded.name) ? uploaded.name : file.filename,
      sizeBytes: typeof uploaded.size === 'number' ? uploaded.size : file.bytes.byteLength,
      webUrl: isString(uploaded.webUrl) ? uploaded.webUrl : '',
    },
  };
}

/**
 * The text of a file the project keeps in SharePoint, read as `subject`;
 * null when they cannot open it there or it has no text to read.
 */
export async function sharePointFileText(
  subject: string,
  file: { driveId: string; itemId: string; filename: string; contentType: string }
): Promise<string | null> {
  const auth = await sharePointFor(subject, false);
  if (isString(auth)) return null;
  const content = await graphDownload(auth, file.driveId, file.itemId, { lane: 'interactive' });
  if (!content.ok) return null;
  const extracted = await extractText(content.val.bytes, {
    fileName: file.filename,
    contentType: content.val.contentType ?? file.contentType,
  });
  return extracted.ok ? extracted.val.text : null;
}
