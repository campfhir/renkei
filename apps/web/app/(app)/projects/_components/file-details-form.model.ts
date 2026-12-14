/**
 * The form that says what one of a project's SharePoint files is about:
 * a title, a description and tags, started from what the organization's
 * model wrote. Tags are typed in one box, separated by commas. Save
 * sends all three, and is off until something has changed.
 */

import type { ProjectFileView } from '@/lib/projects/asking';
import { tagsOf } from '@/lib/projects/file-details';
import type { Call } from './project-screen.model';

export interface DetailsForm {
  title: string;
  description: string;
  /** As typed: "portal, brief". */
  tags: string;
}

export type DetailsField = keyof DetailsForm;
export type DetailsAction = { type: 'typed'; field: DetailsField; value: string };

type Described = Pick<ProjectFileView, 'title' | 'description' | 'tags'>;

export const initDetails = (file: Described): DetailsForm => ({
  title: file.title ?? '',
  description: file.description ?? '',
  tags: file.tags.join(', '),
});

export function detailsReducer(state: DetailsForm, action: DetailsAction): DetailsForm {
  return { ...state, [action.field]: action.value };
}

/** What the form would keep. */
const kept = (form: DetailsForm) => ({
  title: form.title.trim(),
  description: form.description.trim(),
  tags: tagsOf(form.tags),
});

/** Whether the form says something other than the file already does. */
export function hasChanged(file: Described, form: DetailsForm): boolean {
  const now = kept(form);
  const before = kept(initDetails(file));
  return (
    now.title !== before.title ||
    now.description !== before.description ||
    now.tags.join('\n') !== before.tags.join('\n')
  );
}

/** What Save sends; null while nothing has changed. */
export function detailsCall(
  projectId: string,
  file: Described & Pick<ProjectFileView, 'id'>,
  form: DetailsForm
): Call | null {
  if (!hasChanged(file, form)) return null;
  return { url: `/api/projects/${projectId}/files/${file.id}`, method: 'PATCH', body: kept(form) };
}
