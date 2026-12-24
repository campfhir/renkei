/**
 * The Asks tab of a project: the questions and requests people raised,
 * and the FAQ. The team reads every ask and anyone reading along their
 * own (the server sends only those). The project manager or product
 * owner takes a request on as a deliverable, answers an ask — keeping
 * the answer in the FAQ when they say so — declines it, or puts it to a
 * decision; whoever asked withdraws it while it waits.
 */

import { askTitle, canAnswerRequests, type FaqView, type RequestView } from '@/lib/projects/asking';
import type { ProjectView } from '@/lib/projects/plan';
import type { Call } from './project-screen.model';

export const ASK_SHELVES = ['waiting', 'closed', 'faq'] as const;
export type AskShelf = (typeof ASK_SHELVES)[number];

export const ASK_SHELF_LABEL: Record<AskShelf, string> = {
  waiting: 'Waiting',
  closed: 'Closed',
  faq: 'FAQ',
};

export type AnswerKind = 'accept' | 'answer' | 'decline' | 'decide';

/** The answer being written to one ask. */
export interface AnswerDraft {
  requestId: string;
  kind: AnswerKind;
  /** The deliverable's name, when taking it on. */
  name: string;
  milestoneId: string;
  note: string;
  /** Keep the answer in the FAQ. */
  faq: boolean;
  /** Stakeholders vote on the decision it is put to. */
  stakeholdersVote: boolean;
}

/** An answer in the FAQ being written or reworded; `id` null for a new one. */
export interface FaqDraft {
  id: string | null;
  question: string;
  answer: string;
}

export interface AsksState {
  shelf: AskShelf;
  answering: AnswerDraft | null;
  faq: FaqDraft | null;
}

export type AsksAction =
  | { type: 'shelfChosen'; shelf: AskShelf }
  | {
      type: 'answerOpened';
      request: RequestView;
      kind: AnswerKind;
      milestoneId: string;
      stakeholdersVote: boolean;
    }
  | { type: 'answerEdited'; field: 'name' | 'milestoneId' | 'note'; value: string }
  | { type: 'answerSet'; field: 'faq' | 'stakeholdersVote'; on: boolean }
  | { type: 'answerClosed' }
  | { type: 'faqOpened'; faq: FaqView | null }
  | { type: 'faqEdited'; field: 'question' | 'answer'; value: string }
  | { type: 'faqClosed' }
  /** A call went through: what was written is done with, and the chip chosen stays. */
  | { type: 'saved' };

export const initAsks = (shelf: AskShelf = 'waiting'): AsksState => ({
  shelf,
  answering: null,
  faq: null,
});

export function asksReducer(state: AsksState, action: AsksAction): AsksState {
  switch (action.type) {
    case 'shelfChosen':
      return { ...state, shelf: action.shelf };
    case 'answerOpened':
      return {
        ...state,
        faq: null,
        answering: {
          requestId: action.request.id,
          kind: action.kind,
          // A deliverable starts out named as the ask was.
          name: askTitle(action.request).slice(0, 200),
          milestoneId: action.milestoneId,
          note: '',
          faq: false,
          stakeholdersVote: action.stakeholdersVote,
        },
      };
    case 'answerEdited':
      return state.answering
        ? { ...state, answering: { ...state.answering, [action.field]: action.value } }
        : state;
    case 'answerSet':
      return state.answering
        ? { ...state, answering: { ...state.answering, [action.field]: action.on } }
        : state;
    case 'answerClosed':
      return { ...state, answering: null };
    case 'faqOpened':
      return {
        ...state,
        answering: null,
        faq: {
          id: action.faq?.id ?? null,
          question: action.faq?.question ?? '',
          answer: action.faq?.answer ?? '',
        },
      };
    case 'faqEdited':
      return state.faq ? { ...state, faq: { ...state.faq, [action.field]: action.value } } : state;
    case 'faqClosed':
      return { ...state, faq: null };
    case 'saved':
      return initAsks(state.shelf);
  }
}

/** The asks behind each chip, and how many each holds. */
export function shownAsks(project: Pick<ProjectView, 'requests' | 'faqs'>): {
  waiting: RequestView[];
  closed: RequestView[];
  counts: Record<AskShelf, number>;
} {
  const waiting = project.requests.filter((ask) => ask.status === 'open');
  const closed = project.requests.filter((ask) => ask.status !== 'open');
  return {
    waiting,
    closed,
    counts: { waiting: waiting.length, closed: closed.length, faq: project.faqs.length },
  };
}

export interface AskOffers {
  /** Take it on, answer it, decline it. */
  answer: boolean;
  /** Put it to a decision: not once it is waiting on one. */
  decide: boolean;
  /** Take it back: whoever asked, while it waits. */
  withdraw: boolean;
}

export function askOffers(
  project: Pick<ProjectView, 'myRole' | 'closed'>,
  me: string,
  ask: RequestView
): AskOffers {
  const open = ask.status === 'open' && !project.closed;
  const answers = open && canAnswerRequests(project.myRole);
  return {
    answer: answers,
    decide: answers && ask.decisionId === null,
    withdraw: open && ask.askedBy === me,
  };
}

/** Whoever answers asks keeps the FAQ. */
export const keepsFaq = (project: Pick<ProjectView, 'myRole' | 'closed'>): boolean =>
  !project.closed && canAnswerRequests(project.myRole);

/** Why the answer cannot be sent yet; null when it can. */
export function answerProblem(answer: AnswerDraft): string | null {
  if (answer.kind === 'decide') return null;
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
export function answerCall(state: AsksState, projectId: string): Call | null {
  const answer = state.answering;
  if (!answer || answerProblem(answer)) return null;
  const note = answer.note.trim();
  const body =
    answer.kind === 'accept'
      ? {
          answer: 'accept',
          name: answer.name.trim(),
          milestoneId: answer.milestoneId,
          ...(note ? { note } : {}),
        }
      : answer.kind === 'decide'
        ? { answer: 'decide', stakeholdersVote: answer.stakeholdersVote }
        : answer.kind === 'answer'
          ? { answer: 'answer', note, faq: answer.faq }
          : { answer: 'decline', note };
  return { url: `/api/projects/${projectId}/requests/${answer.requestId}`, method: 'PATCH', body };
}

export const withdrawCall = (projectId: string, requestId: string): Call => ({
  url: `/api/projects/${projectId}/requests/${requestId}`,
  method: 'PATCH',
  body: { answer: 'withdraw' },
});

/** Saving the FAQ entry being written; null until it has a question and an answer. */
export function faqCall(state: AsksState, projectId: string): Call | null {
  const faq = state.faq;
  if (!faq || !faq.question.trim() || !faq.answer.trim()) return null;
  const body = { question: faq.question.trim(), answer: faq.answer.trim() };
  return faq.id
    ? { url: `/api/projects/${projectId}/faqs/${faq.id}`, method: 'PATCH', body }
    : { url: `/api/projects/${projectId}/faqs`, method: 'POST', body };
}

export const removeFaqCall = (projectId: string, faqId: string): Call => ({
  url: `/api/projects/${projectId}/faqs/${faqId}`,
  method: 'DELETE',
});

export const ANSWER_TITLE: Record<AnswerKind, string> = {
  accept: 'Take it on',
  answer: 'Answer',
  decline: 'Decline',
  decide: 'Put to a decision',
};
