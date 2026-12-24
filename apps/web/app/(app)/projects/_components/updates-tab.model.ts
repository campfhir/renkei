/**
 * The Updates tab of a project: the updates posted to everyone on it,
 * newest first, and for the project manager or product owner the draft
 * of the next one. A draft is written for them from the plan and the
 * week's work, edited freely, and reaches nobody until they post it.
 * A posted update is the project manager's to correct or delete, one at
 * a time: a correction says it was edited, and tells everyone unless the
 * manager says not to; a delete asks first.
 */

import type { ProjectView } from '@/lib/projects/plan';
import {
  canCorrectUpdates,
  canPostUpdates,
  draftOf,
  type UpdateView,
} from '@/lib/projects/updates';
import type { Call } from './project-screen.model';

export interface UpdatesState {
  /** The draft as the person has changed it; null while it reads as saved. */
  edited: string | null;
  /** The posted update being corrected: its words as typed, and whether everyone is told. */
  correcting: { id: string; text: string; tell: boolean } | null;
  /** The posted update the person was asked about deleting. */
  deleting: string | null;
}

export type UpdatesAction =
  | { type: 'typed'; text: string }
  /** Edit was pressed on a posted update. */
  | { type: 'correctOpened'; update: UpdateView }
  | { type: 'correctTyped'; text: string }
  | { type: 'tellSet'; tell: boolean }
  /** Delete was pressed on a posted update: the screen asks first. */
  | { type: 'deleteAsked'; id: string }
  /** The correction or the question was put away. */
  | { type: 'closed' }
  /** A call went through: the screen shows what the server holds. */
  | { type: 'saved' };

export const initUpdates = (): UpdatesState => ({ edited: null, correcting: null, deleting: null });

export function updatesReducer(state: UpdatesState, action: UpdatesAction): UpdatesState {
  switch (action.type) {
    case 'typed':
      return { ...state, edited: action.text };
    case 'correctOpened':
      return {
        ...state,
        deleting: null,
        correcting: { id: action.update.id, text: action.update.text ?? '', tell: true },
      };
    case 'correctTyped':
      return state.correcting
        ? { ...state, correcting: { ...state.correcting, text: action.text } }
        : state;
    case 'tellSet':
      return state.correcting
        ? { ...state, correcting: { ...state.correcting, tell: action.tell } }
        : state;
    case 'deleteAsked':
      return { ...state, correcting: null, deleting: action.id };
    case 'closed':
      return { ...state, correcting: null, deleting: null };
    case 'saved':
      return initUpdates();
  }
}

type Looked = Pick<ProjectView, 'id' | 'myRole' | 'updates'>;

/** The draft the person looking may edit and post; null for everyone else, and while there is none. */
export const openDraft = (project: Looked): UpdateView | null =>
  canPostUpdates(project.myRole) ? draftOf(project.updates) : null;

/** The draft's words as the box shows them. */
export const draftText = (state: UpdatesState, draft: UpdateView): string =>
  state.edited ?? draft.text ?? '';

/** Whether the box holds changes that are not saved. */
export const changed = (state: UpdatesState, draft: UpdateView): boolean =>
  state.edited !== null && state.edited.trim() !== (draft.text ?? '').trim();

/** Writing the draft from the plan, in place of the one that is open. */
export const writeCall = (project: Looked): Call => ({
  url: `/api/projects/${project.id}/updates`,
  method: 'POST',
  body: {},
});

const draftUrl = (project: Looked, draft: UpdateView): string =>
  `/api/projects/${project.id}/updates/${draft.id}`;

/** Saving the draft as edited; null while nothing changed or the box is empty. */
export function saveCall(state: UpdatesState, project: Looked): Call | null {
  const draft = openDraft(project);
  if (!draft || !changed(state, draft)) return null;
  const text = draftText(state, draft).trim();
  return text ? { url: draftUrl(project, draft), method: 'PATCH', body: { text } } : null;
}

/** Posting the draft as it reads on screen; null while there is nothing to post. */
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

/** Whether the person looking corrects and deletes what was posted. */
export const corrects = (project: Looked): boolean => canCorrectUpdates(project.myRole);

const postedOf = (project: Looked, id: string): UpdateView | null =>
  project.updates.find((update) => update.id === id && update.status === 'posted') ?? null;

/** Saving the correction; null while it says nothing, or nothing new. */
export function correctCall(state: UpdatesState, project: Looked): Call | null {
  const { correcting } = state;
  const update = correcting && corrects(project) ? postedOf(project, correcting.id) : null;
  if (!correcting || !update) return null;
  const text = correcting.text.trim();
  if (!text || text === (update.text ?? '').trim()) return null;
  return {
    url: `/api/projects/${project.id}/updates/${update.id}`,
    method: 'PATCH',
    body: { text, tell: correcting.tell },
  };
}

/** Deleting the posted update the person said yes to. */
export function deleteCall(state: UpdatesState, project: Looked): Call | null {
  const update = state.deleting && corrects(project) ? postedOf(project, state.deleting) : null;
  return update
    ? { url: `/api/projects/${project.id}/updates/${update.id}`, method: 'DELETE' }
    : null;
}

/** Who wrote the draft, as the tab says it. */
export const draftedLine = (draft: UpdateView, nameOf: (subject: string) => string): string =>
  draft.draftedByBot
    ? `Drafted by ${draft.draftedByBot}, ${nameOf(draft.draftedBy)}’s bot.`
    : `Drafted by ${nameOf(draft.draftedBy)}.`;
