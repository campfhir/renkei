import { canAnswerRequests, type RequestAnswer, type RequestView } from '@/lib/projects/asking';
import type { ProjectView } from '@/lib/projects/plan';
import type { Call } from './project-screen.model';

export type AnswerKind = RequestAnswer['kind'];

export interface AnswerDraft {
  requestId: string;
  kind: AnswerKind;
  name: string;
  milestoneId: string;
  note: string;
}

export interface RequestsState {
  draft: string;
  answering: AnswerDraft | null;
}

export type RequestsAction =
  | { type: 'typed'; draft: string }
  | { type: 'answerOpened'; request: RequestView; kind: AnswerKind; milestoneId: string }
  | { type: 'answerEdited'; field: 'name' | 'milestoneId' | 'note'; value: string }
  | { type: 'answerClosed' }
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

export function sendCall(state: RequestsState, projectId: string): Call | null {
  const request = state.draft.trim();
  if (!request) return null;
  return { url: `/api/projects/${projectId}/requests`, method: 'POST', body: { request } };
}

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

export const answers = (project: Pick<ProjectView, 'myRole'>, request: RequestView): boolean =>
  request.status === 'open' && canAnswerRequests(project.myRole);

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
