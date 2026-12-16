/** invariant: a draft reaches nobody until it is posted. */

import type { ProjectView } from '@/lib/projects/plan';
import { canPostUpdates, draftOf, type UpdateView } from '@/lib/projects/updates';
import type { Call } from './project-screen.model';

export interface UpdatesState {
  /** invariant: null while the draft reads as saved. */
  edited: string | null;
}

export type UpdatesAction = { type: 'typed'; text: string } | { type: 'saved' };

export const initUpdates = (): UpdatesState => ({ edited: null });

export function updatesReducer(state: UpdatesState, action: UpdatesAction): UpdatesState {
  switch (action.type) {
    case 'typed':
      return { edited: action.text };
    case 'saved':
      return initUpdates();
  }
}

type Looked = Pick<ProjectView, 'id' | 'myRole' | 'updates'>;

export const openDraft = (project: Looked): UpdateView | null =>
  canPostUpdates(project.myRole) ? draftOf(project.updates) : null;

export const draftText = (state: UpdatesState, draft: UpdateView): string =>
  state.edited ?? draft.text ?? '';

export const changed = (state: UpdatesState, draft: UpdateView): boolean =>
  state.edited !== null && state.edited.trim() !== (draft.text ?? '').trim();

export const writeCall = (project: Looked): Call => ({
  url: `/api/projects/${project.id}/updates`,
  method: 'POST',
  body: {},
});

const draftUrl = (project: Looked, draft: UpdateView): string =>
  `/api/projects/${project.id}/updates/${draft.id}`;

export function saveCall(state: UpdatesState, project: Looked): Call | null {
  const draft = openDraft(project);
  if (!draft || !changed(state, draft)) return null;
  const text = draftText(state, draft).trim();
  return text ? { url: draftUrl(project, draft), method: 'PATCH', body: { text } } : null;
}

export function postCall(state: UpdatesState, project: Looked): Call | null {
  const draft = openDraft(project);
  if (!draft) return null;
  const text = draftText(state, draft).trim();
  return text
    ? { url: draftUrl(project, draft), method: 'PATCH', body: { post: true, text } }
    : null;
}

export function discardCall(project: Looked): Call | null {
  const draft = openDraft(project);
  return draft ? { url: draftUrl(project, draft), method: 'DELETE' } : null;
}

export const draftedLine = (draft: UpdateView, nameOf: (subject: string) => string): string =>
  draft.draftedByBot
    ? `Drafted by ${draft.draftedByBot}, ${nameOf(draft.draftedBy)}’s bot.`
    : `Drafted by ${nameOf(draft.draftedBy)}.`;
