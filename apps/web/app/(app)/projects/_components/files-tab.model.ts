/**
 * invariant: everyone on the project opens the files; everyone but a
 * stakeholder adds and removes them. A project whose manager chose a
 * SharePoint folder sends a file there; any other uploads it to the person's
 * library and then puts it on the project.
 */

import { isRecord, isString } from '@renkei/guards';
import { canKeepFiles, type ProjectFileView } from '@/lib/projects/asking';
import { canMoveFiles, toStart } from '@/lib/projects/moving';
import type { ProjectView } from '@/lib/projects/plan';
import { canSetFolder, folderLabel } from '@/lib/projects/sharepoint';
import type { Call } from './project-screen.model';

export interface FilesState {
  /** invariant: the name of the file on its way up; null when none is. */
  uploading: string | null;
  error: string | null;
}

export type FilesAction =
  | { type: 'uploadStarted'; filename: string }
  | { type: 'uploadFailed'; error: string }
  | { type: 'uploadDone' };

export const initFiles = (): FilesState => ({ uploading: null, error: null });

export function filesReducer(state: FilesState, action: FilesAction): FilesState {
  switch (action.type) {
    case 'uploadStarted':
      return { uploading: action.filename, error: null };
    case 'uploadFailed':
      return { uploading: null, error: action.error };
    case 'uploadDone':
      return initFiles();
  }
}

export const keepsFiles = (project: Pick<ProjectView, 'myRole'>): boolean =>
  canKeepFiles(project.myRole);

export const choosesFolder = (project: Pick<ProjectView, 'myRole'>): boolean =>
  canSetFolder(project.myRole);

type Named = { name: string; type: string };
const named = (file: Named): string =>
  new URLSearchParams({
    filename: file.name,
    ...(file.type ? { contentType: file.type } : {}),
  }).toString();

export const uploadUrl = (project: Pick<ProjectView, 'id' | 'folder'>, file: Named): string =>
  project.folder
    ? `/api/projects/${project.id}/files/upload?${named(file)}`
    : `/api/chat/attachments?${named(file)}`;

export const keptLine = (project: Pick<ProjectView, 'folder'>): string =>
  project.folder
    ? `New files go to SharePoint: ${folderLabel(project.folder)}.`
    : 'Files are kept in Renkei.';

type Files = Pick<ProjectView, 'files'>;

/**
 * invariant: a file with a `move` is one still in Renkei on a project that
 * keeps its files in SharePoint.
 */
export const stillHere = (project: Files): number =>
  project.files.filter((file) => file.move !== null).length;

/**
 * why: while a file is on its way to SharePoint, or one just added there is
 * being described, the tab reads the project again to show how it ends.
 */
export const watchesFiles = (project: Files): boolean =>
  project.files.some((file) => file.move?.state === 'moving' || file.describing);

/** invariant: a file in SharePoint is described on the project; one in Renkei, in the library. */
export const editsDetails = (
  project: Pick<ProjectView, 'myRole'>,
  file: Pick<ProjectFileView, 'keptIn'>
): boolean => keepsFiles(project) && file.keptIn === 'sharepoint';

/** invariant: only a title that says more than the name does. */
export const shownTitle = (file: Pick<ProjectFileView, 'title' | 'filename'>): string | null =>
  file.title && file.title !== file.filename ? file.title : null;

/** invariant: null when no files are still in Renkei. */
export function movesLine(project: Files): string | null {
  const here = stillHere(project);
  if (here === 0) return null;
  const files = here === 1 ? '1 file is' : `${here} files are`;
  return `${files} still in Renkei. Each moves to SharePoint in the background, and is deleted from Renkei once SharePoint has it.`;
}

/** invariant: the project manager can start the moves nothing is carrying. */
export const offersMove = (project: Files & Pick<ProjectView, 'myRole'>): boolean =>
  canMoveFiles(project.myRole) && toStart(project.files.map((file) => file.move)) > 0;

export const moveCall = (projectId: string): Call => ({
  url: `/api/projects/${projectId}/files/move`,
  method: 'POST',
});

/** invariant: this goes back to keeping new files in Renkei. */
export const stopCall = (projectId: string): Call => ({
  url: `/api/projects/${projectId}/folder`,
  method: 'DELETE',
});

export const addCall = (projectId: string, artifactId: string): Call => ({
  url: `/api/projects/${projectId}/files`,
  method: 'POST',
  body: { artifactId },
});

export const removeCall = (projectId: string, file: ProjectFileView): Call => ({
  url: `/api/projects/${projectId}/files/${file.id}`,
  method: 'DELETE',
});

export const filesLead = (project: Pick<ProjectView, 'myRole'>): string =>
  keepsFiles(project)
    ? 'Documents the project works from: briefs, contracts, research. Everyone on the project can open them, and the assistant answers from them.'
    : 'Documents the project works from. You can open them, and ask the assistant about them.';

export function attachmentId(answer: unknown): string | null {
  const attachment = isRecord(answer) ? answer.attachment : null;
  return isRecord(attachment) && isString(attachment.id) ? attachment.id : null;
}

export const errorOf = (answer: unknown): string | null =>
  isRecord(answer) && isString(answer.error) ? answer.error : null;
