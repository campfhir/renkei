/**
 * The Requests tab of a project: what people asked for, and the answer
 * to each. Anyone on the project asks; the project manager or product
 * owner answers one by taking it on as a deliverable, answering it with
 * a note, or declining it with one.
 */

import { canAnswerRequests, type RequestAnswer, type RequestView } from '@/lib/projects/asking';
import type { ProjectView } from '@/lib/projects/plan';
import type { Call } from './project-screen.model';

export type AnswerKind = RequestAnswer['kind'];

/** The answer being written to one request. */
export interface AnswerDraft {
  requestId: string;
  kind: AnswerKind;
  /** The deliverable's name, when taking it on. */
  name: string;
  milestoneId: string;
  note: string;
}

export interface RequestsState {
  /** What the person is asking for. */
  draft: string;
  answering: AnswerDraft | null;
}

export type RequestsAction =
  | { type: 'typed'; draft: string }
  | { type: 'answerOpened'; request: RequestView; kind: AnswerKind; milestoneId: string }
  | { type: 'answerEdited'; field: 'name' | 'milestoneId' | 'note'; value: string }
  | { type: 'answerClosed' }
  /** A call went through: what was written is done with. */
  | { type: 'saved' };

export const initRequests = (): RequestsState => ({ draft: '', answering: null });

export function requestsReducer(state: RequestsState, action: RequestsAction): RequestsState {
  switch (action.type) {
    case 'typed':
      return { ...state, draft: action.draft };
    case 'answerOpened':
      return {
        ...state,
        answering: {
          requestId: action.request.id,
          kind: action.kind,
          // A deliverable starts out named as it was asked for.
          name: (action.request.text ?? '').slice(0, 200),
          milestoneId: action.milestoneId,
          note: '',
        },
      };
    case 'answerEdited':
      return state.answering
        ? { ...state, answering: { ...state.answering, [action.field]: action.value } }
        : state;
    case 'answerClosed':
      return { ...state, answering: null };
    case 'saved':
      return initRequests();
  }
}

/** Sending what was typed as a request; null while there is nothing to send. */
export function sendCall(state: RequestsState, projectId: string): Call | null {
  const request = state.draft.trim();
  if (!request) return null;
  return { url: `/api/projects/${projectId}/requests`, method: 'POST', body: { request } };
}

/** Why the answer cannot be sent yet; null when it can. */
export function answerProblem(answer: AnswerDraft): string | null {
  if (answer.kind === 'accept') {
    if (!answer.name.trim()) return 'Give the deliverable a name.';
    return answer.milestoneId ? null : 'Add a milestone to the plan first.';
  }
  if (answer.note.trim()) return null;
  return answer.kind === 'decline'
    ? 'Say why, so they are not left guessing.'
    : 'Write the answer.';
}

/** The answer as the route takes it; null while it cannot be sent. */
export function answerCall(state: RequestsState, projectId: string): Call | null {
  const answer = state.answering;
  if (!answer || answerProblem(answer)) return null;
  const note = answer.note.trim();
  return {
    url: `/api/projects/${projectId}/requests/${answer.requestId}`,
    method: 'PATCH',
    body:
      answer.kind === 'accept'
        ? {
            answer: 'accept',
            name: answer.name.trim(),
            milestoneId: answer.milestoneId,
            ...(note ? { note } : {}),
          }
        : { answer: answer.kind, note },
  };
}

/** Whether the person looking answers this request. */
export const answers = (project: Pick<ProjectView, 'myRole'>, request: RequestView): boolean =>
  request.status === 'open' && canAnswerRequests(project.myRole);

/** What the tab says above the list, by who is looking. */
export const requestsLead = (project: Pick<ProjectView, 'myRole'>): string =>
  canAnswerRequests(project.myRole)
    ? 'What people asked for. Take a request on as a deliverable, answer it, or decline it; nothing becomes work until you do.'
    : project.myRole === 'stakeholder'
      ? 'What you asked for, and the answer to each.'
      : 'What people asked for, and how the project manager or product owner answered.';

export const ANSWER_TITLE: Record<AnswerKind, string> = {
  accept: 'Take it on',
  answer: 'Answer it',
  decline: 'Decline it',
};
