/**
 * invariant: once a project has a folder, a file added to it goes to
 * SharePoint and the project keeps a pointer to it; without one, files
 * stay in Renkei as they did.
 *
 * security: a file in SharePoint is SharePoint's. It is not sealed under
 * the project's key, and who opens it there is SharePoint's to decide.
 */

import { isRecord, isString } from '@renkei/guards';
import type { Read } from './requests';
import type { ProjectRole } from './roles';

export interface FolderView {
  site: string;
  library: string;
  /** invariant: the folder's path inside the library; empty for the library's top. */
  path: string;
  url: string;
}

export interface FolderOption {
  id: string;
  name: string;
}

export type FolderQuestion =
  | { kind: 'sites'; query: string }
  | { kind: 'libraries'; siteId: string }
  | { kind: 'folders'; driveId: string; folderId: string | null };

/** invariant: the project manager says where the project's documents live. */
export const canSetFolder = (role: ProjectRole): boolean => role === 'manager';

/** example: "Intranet › Documents › Projects/Portal". */
export const folderLabel = (folder: FolderView): string =>
  [folder.site, folder.library, folder.path].filter(Boolean).join(' › ');

const ID_MAX_CHARS = 400;
const id = (value: unknown): string | null =>
  isString(value) && value.length > 0 && value.length <= ID_MAX_CHARS ? value : null;

/** invariant: a `folderId` of null is the library's top. */
export function readFolderChoice(
  body: unknown
): Read<{ driveId: string; folderId: string | null }> {
  const driveId = isRecord(body) ? id(body.driveId) : null;
  if (!driveId) return { ok: false, error: 'Choose a library first.' };
  const folder = isRecord(body) ? body.folderId : null;
  if (folder === null || folder === undefined)
    return { ok: true, value: { driveId, folderId: null } };
  const folderId = id(folder);
  return folderId
    ? { ok: true, value: { driveId, folderId } }
    : { ok: false, error: 'That is not a folder.' };
}

export function readFolderQuestion(params: URLSearchParams): FolderQuestion {
  const driveId = id(params.get('drive'));
  if (driveId) return { kind: 'folders', driveId, folderId: id(params.get('folder')) };
  const siteId = id(params.get('site'));
  if (siteId) return { kind: 'libraries', siteId };
  return { kind: 'sites', query: (params.get('q') ?? '').trim().slice(0, 100) };
}

const part = encodeURIComponent;

export function questionPath(question: FolderQuestion): string {
  switch (question.kind) {
    case 'sites':
      return `/sites?search=${part(question.query || '*')}&$top=25&$select=id,displayName`;
    case 'libraries':
      return `/sites/${part(question.siteId)}/drives?$select=id,name`;
    case 'folders': {
      const parent = question.folderId ? `items/${part(question.folderId)}` : 'root';
      return `/drives/${part(question.driveId)}/${parent}/children?$select=id,name,folder&$top=200`;
    }
  }
}

export function optionsOf(question: FolderQuestion, rows: readonly unknown[]): FolderOption[] {
  return rows.flatMap((row): FolderOption[] => {
    if (!isRecord(row) || !isString(row.id)) return [];
    if (question.kind === 'folders' && !isRecord(row.folder)) return [];
    const name = question.kind === 'sites' ? row.displayName : row.name;
    return isString(name) && name ? [{ id: row.id, name }] : [];
  });
}

export const folderItemPath = (driveId: string, folderId: string | null): string =>
  `/drives/${part(driveId)}/${folderId ? `items/${part(folderId)}` : 'root'}`;

export const uploadItemPath = (driveId: string, folderId: string, filename: string): string =>
  `/drives/${part(driveId)}/items/${part(folderId)}:/${part(filename)}:`;

/**
 * vendor: Graph's item gives its parent's path as
 * `/drives/{id}/root:/Projects`, beside its own name. The library's top
 * has none.
 */
export function folderPathOf(item: Record<string, unknown>): string {
  if (isRecord(item.root)) return '';
  const parent = isRecord(item.parentReference) ? item.parentReference.path : null;
  const above =
    isString(parent) && parent.includes(':') ? parent.slice(parent.indexOf(':') + 1) : '';
  const name = isString(item.name) ? item.name : '';
  return [...above.split('/').map(decode), name].filter(Boolean).join('/');
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * vendor: SharePoint refuses " * : < > ? / \ | in a file's name, and a
 * name that ends in a dot or a space.
 */
export function sharePointName(filename: string): string {
  const cleaned = filename
    .replace(/["*:<>?/\\|]/g, '-')
    .trim()
    .replace(/[. ]+$/, '');
  return cleaned.slice(0, 200) || 'file';
}
