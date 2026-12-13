/**
 * "Tickets" on a deliverable's page (tickets-card.tsx): the Jira and
 * Service Management tickets the deliverable is tied to, each with its
 * title and where it stands as Jira shows it to the person looking, and
 * the box a ticket is tied from. The component loads the list and sends
 * the calls; what Add sends, when it may be pressed and what the card
 * says are here.
 */

import type { ProjectView, DeliverableView } from '@/lib/projects/plan';
import {
  TICKETS_MAX,
  ticketKeyOf,
  ticketRefusal,
  type TicketStage,
  type TicketsView,
} from '@/lib/projects/tickets';
import type { Call } from './project-screen.model';

export interface TicketsState {
  /** Null until it is loaded. */
  view: TicketsView | null;
  /** What the person is typing: a key or a pasted link. */
  draft: string;
  /** A call is on its way. */
  sending: boolean;
  error: string | null;
}

export type TicketsAction =
  | { type: 'loaded'; view: TicketsView }
  | { type: 'typed'; value: string }
  /** A ticket is being tied or taken off. */
  | { type: 'sent' }
  /** The server did it. */
  | { type: 'saved' }
  | { type: 'failed'; error: string };

export const initTickets = (): TicketsState => ({
  view: null,
  draft: '',
  sending: false,
  error: null,
});

export function ticketsReducer(state: TicketsState, action: TicketsAction): TicketsState {
  switch (action.type) {
    case 'loaded':
      return { ...state, view: action.view };
    case 'typed':
      return { ...state, draft: action.value, error: null };
    case 'sent':
      return { ...state, sending: true, error: null };
    case 'saved':
      return { ...state, draft: '', sending: false };
    case 'failed':
      return { ...state, sending: false, error: action.error };
  }
}

/** Whether the person looking ties and unties this deliverable's tickets. */
export const tiesTickets = (
  project: Pick<ProjectView, 'myRole'>,
  me: string,
  deliverable: Pick<DeliverableView, 'ownerSubject'>
): boolean => ticketRefusal(project.myRole, me, deliverable) === null;

const tied = (state: TicketsState): string[] =>
  (state.view?.tickets ?? []).map((ticket) => ticket.key);

/**
 * Why what is typed cannot be added, for the line under the box; null
 * while the box is empty or names a ticket that can be.
 */
export function draftProblem(state: TicketsState): string | null {
  if (!state.draft.trim()) return null;
  const key = ticketKeyOf(state.draft);
  if (!key) return 'Type a key like ENG-789, or paste the ticket’s link.';
  if (tied(state).includes(key)) return `${key} is already here.`;
  if (tied(state).length >= TICKETS_MAX)
    return `A deliverable holds at most ${TICKETS_MAX} tickets.`;
  return null;
}

export const ticketsUrl = (projectId: string, deliverableId: string): string =>
  `/api/projects/${projectId}/deliverables/${deliverableId}/tickets`;

/** What Add sends; null while there is nothing it can send or a call is on its way. */
export function addCall(
  state: TicketsState,
  projectId: string,
  deliverableId: string
): Call | null {
  const key = ticketKeyOf(state.draft);
  if (!key || state.view === null || state.sending || draftProblem(state)) return null;
  return { url: ticketsUrl(projectId, deliverableId), method: 'POST', body: { ticket: key } };
}

export const removeCall = (projectId: string, deliverableId: string, key: string): Call => ({
  url: `${ticketsUrl(projectId, deliverableId)}/${encodeURIComponent(key)}`,
  method: 'DELETE',
});

/** The line that says why tickets show as keys alone; null when Jira was asked. */
export const unreadNotice = (state: TicketsState): string | null =>
  state.view !== null && !state.view.connected && state.view.tickets.length > 0
    ? 'Connect Jira to see what these tickets say and where they stand.'
    : null;

export const STAGE_LABEL: Record<TicketStage, string> = {
  todo: 'To do',
  doing: 'In progress',
  done: 'Done',
};
