'use client';

/**
 * "Tickets" on a deliverable: the Jira and Service Management tickets
 * it is tied to, for everyone on the project, each with its title and
 * where it stands as Jira shows it to the person looking; and, for
 * whoever may change the deliverable, the box to tie another. A ticket
 * only shows here: it never moves the deliverable. The rules are
 * tickets-card.model.ts's.
 */

import { useCallback, useEffect, useReducer } from 'react';
import Link from 'next/link';
import { Icon, ICONS } from '@/components/icons';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import type { TicketStage, TicketsView } from '@/lib/projects/tickets';
import { Badge, Button, Card, IconButton, Input, Notice, type BadgeTone } from '@renkei/ui';
import type { Call } from './project-screen.model';
import {
  addCall,
  draftProblem,
  initTickets,
  removeCall,
  STAGE_LABEL,
  ticketsReducer,
  ticketsUrl,
  unreadNotice,
} from './tickets-card.model';

const STAGE_TONE: Record<TicketStage, BadgeTone> = {
  todo: 'neutral',
  doing: 'blue',
  done: 'green',
};
const MUTED = 'text-sm text-gray-600 dark:text-gray-400';

export default function TicketsCard({
  projectId,
  deliverableId,
  mayTie,
}: {
  projectId: string;
  deliverableId: string;
  /** Whether the person looking ties and unties tickets here. */
  mayTie: boolean;
}) {
  const [state, dispatch] = useReducer(ticketsReducer, undefined, initTickets);
  const url = ticketsUrl(projectId, deliverableId);

  const load = useCallback(async () => {
    const result = await getJson<TicketsView>(url);
    if (result.data) dispatch({ type: 'loaded', view: result.data });
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (call: Call) => {
    dispatch({ type: 'sent' });
    const result = await sendJsonFull(call.url, call.method, call.body);
    if (result.error) {
      dispatch({ type: 'failed', error: result.error });
      return;
    }
    dispatch({ type: 'saved' });
    await load();
  };

  const add = addCall(state, projectId, deliverableId);
  const problem = draftProblem(state);
  const notice = unreadNotice(state);
  const tickets = state.view?.tickets ?? [];
  if (!mayTie && tickets.length === 0) return null;

  return (
    <Card padding="lg" role="region" aria-label="Tickets" title="Tickets">
      {tickets.length === 0 ? (
        <p className={MUTED}>
          {state.view === null
            ? 'Loading…'
            : 'Tie this to the Jira or Service Management tickets the work is tracked in.'}
        </p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {tickets.map((ticket) => (
            <li
              key={ticket.key}
              aria-label={ticket.key}
              className="flex items-start gap-2 py-2.5 text-sm first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {ticket.card ? (
                    <a
                      href={ticket.card.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {ticket.key}
                    </a>
                  ) : (
                    <span className="font-medium">{ticket.key}</span>
                  )}
                  {ticket.card ? (
                    <Badge tone={STAGE_TONE[ticket.card.stage]}>
                      {ticket.card.status || STAGE_LABEL[ticket.card.stage]}
                    </Badge>
                  ) : null}
                </div>
                <p className={`${MUTED} break-words`}>
                  {ticket.card
                    ? ticket.card.title
                    : state.view?.connected
                      ? 'Jira did not show you this ticket.'
                      : null}
                </p>
              </div>
              {mayTie ? (
                <IconButton
                  size="sm"
                  label={`Take ${ticket.key} off`}
                  disabled={state.sending}
                  onClick={() => void send(removeCall(projectId, deliverableId, ticket.key))}
                >
                  <Icon path={ICONS.close} className="h-4 w-4" />
                </IconButton>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {notice ? (
        <p className={`${MUTED} mt-3`}>
          {notice}{' '}
          <Link
            href="/preferences/connectors"
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Connectors
          </Link>
        </p>
      ) : null}
      {mayTie ? (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (add) void send(add);
          }}
        >
          <div className="flex items-center gap-2">
            <Input
              uiSize="sm"
              aria-label="Ticket key or link"
              placeholder="ENG-789 or its link"
              value={state.draft}
              onChange={(event) => dispatch({ type: 'typed', value: event.target.value })}
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={!add}
              className="shrink-0"
            >
              Add
            </Button>
          </div>
          {problem ? <p className="text-xs text-gray-500 dark:text-gray-400">{problem}</p> : null}
          {state.error ? <Notice tone="error">{state.error}</Notice> : null}
        </form>
      ) : null}
    </Card>
  );
}
