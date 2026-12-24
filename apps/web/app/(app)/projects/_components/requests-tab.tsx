'use client';

/**
 * A project's Requests tab: what people asked for and how each was
 * answered. Who asks, who answers and what an answer sends are
 * requests-tab.model.ts's.
 */

import { useReducer } from 'react';
import Link from 'next/link';
import Modal from '@/components/modal';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
  type BadgeTone,
} from '@renkei/ui';
import { REQUEST_STATUS_LABEL, type RequestStatus, type RequestView } from '@/lib/projects/asking';
import { shortDay } from '@/lib/projects/plan';
import type { TabProps } from './project-screen';
import {
  ANSWER_TITLE,
  answerCall,
  answerProblem,
  answers,
  initRequests,
  requestsLead,
  requestsReducer,
  sendCall,
  type AnswerKind,
} from './requests-tab.model';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';

const STATUS_TONE: Record<RequestStatus, BadgeTone> = {
  open: 'amber',
  accepted: 'green',
  answered: 'blue',
  declined: 'neutral',
};

export default function RequestsTab({ state: screen, act, today }: TabProps) {
  const { project, busy } = screen;
  const [state, dispatch] = useReducer(requestsReducer, undefined, initRequests);
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const on = (iso: string) => shortDay(iso.slice(0, 10), today);
  const firstMilestone = project.milestones[0]?.id ?? '';

  const send = async (call: ReturnType<typeof sendCall>) => {
    if (call && (await act(call))) dispatch({ type: 'saved' });
  };
  const open = (request: RequestView, kind: AnswerKind) =>
    dispatch({ type: 'answerOpened', request, kind, milestoneId: firstMilestone });
  const answering = state.answering;
  const problem = answering ? answerProblem(answering) : null;

  return (
    <div className="space-y-4">
      {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
      <Card
        padding="lg"
        title="Ask for something"
        className={project.closed ? 'hidden' : undefined}
      >
        <p className={MUTED}>
          Something you would like done or changed. It becomes work only if the project manager or
          product owner takes it on.
        </p>
        <Textarea
          aria-label="Your request"
          className="mt-3"
          rows={2}
          value={state.draft}
          placeholder="What would you like done or changed?"
          onChange={(event) => dispatch({ type: 'typed', draft: event.target.value })}
        />
        <div className="mt-3">
          <Button
            onClick={() => void send(sendCall(state, project.id))}
            disabled={busy || sendCall(state, project.id) === null}
          >
            Send request
          </Button>
        </div>
      </Card>

      <Card padding="lg" title="Requests" role="region" aria-label="Requests">
        <p className={MUTED}>{requestsLead(project)}</p>
        {project.requests.length === 0 ? (
          <p className={`${MUTED} mt-3`}>Nothing has been asked for yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
            {project.requests.map((request) => (
              <li key={request.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <Badge tone={STATUS_TONE[request.status]}>
                    {REQUEST_STATUS_LABEL[request.status]}
                  </Badge>
                  <span className="text-gray-600 dark:text-gray-400">
                    {nameOf(request.askedBy)} · {on(request.askedAt)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm">
                  {request.text ?? 'This request cannot be read right now.'}
                </p>
                {request.status !== 'open' ? (
                  <p className={MUTED}>
                    {nameOf(request.answeredBy)}
                    {request.answeredAt ? ` · ${on(request.answeredAt)}` : ''}
                    {request.note ? `: ${request.note}` : ''}
                    {request.deliverableId ? (
                      <>
                        {' '}
                        <Link
                          href={`/projects/${project.id}/deliverables/${request.deliverableId}`}
                          className="text-blue-600 hover:underline dark:text-blue-400"
                        >
                          See the deliverable
                        </Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {answers(project, request) ? (
                  <div className={BUTTONS}>
                    <Button size="sm" onClick={() => open(request, 'accept')}>
                      Take it on
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => open(request, 'answer')}>
                      Answer
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => open(request, 'decline')}>
                      Decline
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {answering ? (
        <Modal
          title={ANSWER_TITLE[answering.kind]}
          onClose={() => dispatch({ type: 'answerClosed' })}
        >
          <div className="space-y-3">
            {answering.kind === 'accept' ? (
              <>
                <p className={MUTED}>
                  It becomes a deliverable in the plan, for you to give to someone.
                </p>
                <Field label="Deliverable">
                  {(id) => (
                    <Input
                      id={id}
                      value={answering.name}
                      onChange={(event) =>
                        dispatch({ type: 'answerEdited', field: 'name', value: event.target.value })
                      }
                    />
                  )}
                </Field>
                <Field label="Under milestone">
                  {(id) => (
                    <Select
                      id={id}
                      value={answering.milestoneId}
                      onChange={(event) =>
                        dispatch({
                          type: 'answerEdited',
                          field: 'milestoneId',
                          value: event.target.value,
                        })
                      }
                    >
                      {project.milestones.map((milestone) => (
                        <option key={milestone.id} value={milestone.id}>
                          {milestone.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </>
            ) : null}
            <Field label={answering.kind === 'accept' ? 'Note (optional)' : 'Note'}>
              {(id) => (
                <Textarea
                  id={id}
                  rows={3}
                  value={answering.note}
                  onChange={(event) =>
                    dispatch({ type: 'answerEdited', field: 'note', value: event.target.value })
                  }
                />
              )}
            </Field>
            {screen.error ? <Notice tone="error">{screen.error}</Notice> : null}
            {problem && answering.kind === 'accept' && !answering.milestoneId ? (
              <Notice tone="warning">{problem}</Notice>
            ) : null}
            <div className={`${BUTTONS} justify-end`}>
              <Button variant="secondary" onClick={() => dispatch({ type: 'answerClosed' })}>
                Cancel
              </Button>
              <Button
                disabled={busy || problem !== null}
                onClick={() => void send(answerCall(state, project.id))}
              >
                {ANSWER_TITLE[answering.kind]}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
