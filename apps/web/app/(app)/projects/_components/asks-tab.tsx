'use client';

/**
 * A project's Asks tab: the questions and requests raised on it, how
 * each was answered, and the FAQ. Who sees what, who answers and what
 * an answer sends are asks-tab.model.ts's.
 */

import { useReducer } from 'react';
import Link from 'next/link';
import Modal from '@/components/modal';
import PersonFace from '@/components/person-face';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  Field,
  Input,
  Notice,
  Select,
  Switch,
  Textarea,
  type BadgeTone,
} from '@renkei/ui';
import {
  ASK_KIND_LABEL,
  askTitle,
  REQUEST_STATUS_LABEL,
  type FaqView,
  type RequestStatus,
  type RequestView,
} from '@/lib/projects/asking';
import { shortDay } from '@/lib/projects/plan';
import { ROLE_LABEL } from '@/lib/projects/roles';
import {
  ANSWER_TITLE,
  answerCall,
  answerProblem,
  ASK_SHELF_LABEL,
  ASK_SHELVES,
  askOffers,
  asksReducer,
  faqCall,
  initAsks,
  keepsFaq,
  removeFaqCall,
  shownAsks,
  withdrawCall,
  type AnswerKind,
} from './asks-tab.model';
import { choiceChip } from './choice-chip';
import type { Call } from './project-screen.model';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';
const LINK = 'text-blue-600 hover:underline dark:text-blue-400';

const STATUS_TONE: Record<RequestStatus, BadgeTone> = {
  open: 'amber',
  accepted: 'green',
  answered: 'green',
  declined: 'neutral',
  withdrawn: 'neutral',
};

export default function AsksTab({ state: screen, act, today }: TabProps) {
  const { project, busy, me } = screen;
  const [state, dispatch] = useReducer(asksReducer, undefined, () => initAsks());
  const shown = shownAsks(project);
  const member = (subject: string | null) =>
    project.members.find((item) => item.subject === subject) ?? null;
  const nameOf = (subject: string | null) => member(subject)?.name ?? 'Someone who has left';
  const on = (iso: string) => shortDay(iso.slice(0, 10), today);
  const firstMilestone = project.milestones[0]?.id ?? '';

  const send = async (call: Call | null) => {
    if (call && (await act(call))) dispatch({ type: 'saved' });
  };
  const open = (request: RequestView, kind: AnswerKind) =>
    dispatch({
      type: 'answerOpened',
      request,
      kind,
      milestoneId: firstMilestone,
      stakeholdersVote: project.stakeholdersVote,
    });
  const answering = state.answering;
  const problem = answering ? answerProblem(answering) : null;
  const asks = state.shelf === 'waiting' ? shown.waiting : shown.closed;

  return (
    <div className="space-y-4">
      {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        {ASK_SHELVES.map((shelf) => (
          <button
            key={shelf}
            type="button"
            aria-pressed={state.shelf === shelf}
            className={choiceChip(state.shelf === shelf)}
            onClick={() => dispatch({ type: 'shelfChosen', shelf })}
          >
            {ASK_SHELF_LABEL[shelf]} · {shown.counts[shelf]}
          </button>
        ))}
        <span className="flex-1" />
        {state.shelf === 'faq' && keepsFaq(project) ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => dispatch({ type: 'faqOpened', faq: null })}
          >
            Add an answer
          </Button>
        ) : project.closed ? null : (
          <Link
            href={`/projects/${project.id}?tab=chat`}
            className={buttonClass('secondary', 'sm')}
          >
            Ask in Chat
          </Link>
        )}
      </div>

      {state.shelf === 'faq' ? (
        project.faqs.length === 0 ? (
          <Card padding="lg">
            <p className={MUTED}>No answers kept yet.</p>
          </Card>
        ) : (
          project.faqs.map((faq) => (
            <FaqCard
              key={faq.id}
              faq={faq}
              by={`${nameOf(faq.answeredBy)} · ${on(faq.updatedAt)}`}
              keeps={keepsFaq(project)}
              busy={busy}
              onEdit={() => dispatch({ type: 'faqOpened', faq })}
              onRemove={() => void send(removeFaqCall(project.id, faq.id))}
            />
          ))
        )
      ) : asks.length === 0 ? (
        <Card padding="lg">
          <p className={MUTED}>
            {state.shelf === 'waiting' ? 'Nothing is waiting.' : 'Nothing closed yet.'}
          </p>
        </Card>
      ) : (
        asks.map((ask) => {
          const may = askOffers(project, me, ask);
          const asker = member(ask.askedBy);
          return (
            <Card key={ask.id} padding="lg" role="region" aria-label={askTitle(ask)}>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={ask.kind === 'request' ? 'blue' : 'neutral'}>
                    {ASK_KIND_LABEL[ask.kind]}
                  </Badge>
                  {ask.status !== 'open' ? (
                    <Badge tone={STATUS_TONE[ask.status]}>{REQUEST_STATUS_LABEL[ask.status]}</Badge>
                  ) : ask.decisionId ? (
                    <Link href={`/projects/${project.id}?tab=decisions`}>
                      <Badge tone="amber">To decide</Badge>
                    </Link>
                  ) : null}
                  <span className="flex-1" />
                  <span className="text-xs text-gray-500">{on(ask.askedAt)}</span>
                </div>
                <h2 className="font-semibold">{askTitle(ask)}</h2>
                {ask.title && ask.text ? (
                  <p className={`${MUTED} whitespace-pre-wrap`}>{ask.text}</p>
                ) : null}
                <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <PersonFace subject={ask.askedBy} name={nameOf(ask.askedBy)} size="sm" />
                  {nameOf(ask.askedBy)}
                  {asker ? ` · ${ROLE_LABEL[asker.role]}` : ''}
                </p>
                {ask.status !== 'open' && ask.status !== 'withdrawn' ? (
                  <p className="text-sm">
                    {ask.note ? <span className="whitespace-pre-wrap">{ask.note} </span> : null}
                    <span className="text-gray-600 dark:text-gray-400">
                      {nameOf(ask.answeredBy)}
                      {ask.answeredAt ? ` · ${on(ask.answeredAt)}` : ''}
                    </span>
                    {ask.deliverableId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/projects/${project.id}/deliverables/${ask.deliverableId}`}
                          className={LINK}
                        >
                          See the deliverable
                        </Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {may.answer || may.withdraw ? (
                  <div className={BUTTONS}>
                    {may.answer && ask.kind === 'request' ? (
                      <Button size="sm" onClick={() => open(ask, 'accept')}>
                        Take it on
                      </Button>
                    ) : null}
                    {may.answer ? (
                      <Button
                        variant={ask.kind === 'request' ? 'secondary' : 'primary'}
                        size="sm"
                        onClick={() => open(ask, 'answer')}
                      >
                        Answer
                      </Button>
                    ) : null}
                    {may.decide ? (
                      <Button variant="secondary" size="sm" onClick={() => open(ask, 'decide')}>
                        Put to a decision
                      </Button>
                    ) : null}
                    {may.answer ? (
                      <Button variant="secondary" size="sm" onClick={() => open(ask, 'decline')}>
                        Decline
                      </Button>
                    ) : null}
                    {may.withdraw ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={busy}
                        onClick={() => void send(withdrawCall(project.id, ask.id))}
                      >
                        Withdraw
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Card>
          );
        })
      )}

      {answering ? (
        <Modal
          title={ANSWER_TITLE[answering.kind]}
          onClose={() => dispatch({ type: 'answerClosed' })}
        >
          <div className="space-y-3">
            {answering.kind === 'accept' ? (
              <>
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
            {answering.kind === 'decide' ? (
              project.stakeholdersVote ? (
                <label className="flex items-center gap-3 text-sm">
                  <Switch
                    label="Stakeholders vote on this"
                    checked={answering.stakeholdersVote}
                    onChange={(value) =>
                      dispatch({ type: 'answerSet', field: 'stakeholdersVote', on: value })
                    }
                  />
                  Stakeholders vote on this
                </label>
              ) : (
                <p className={MUTED}>It opens for the team’s vote.</p>
              )
            ) : (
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
            )}
            {answering.kind === 'answer' ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={answering.faq}
                  onChange={(event) =>
                    dispatch({ type: 'answerSet', field: 'faq', on: event.target.checked })
                  }
                />
                Add to the FAQ
              </label>
            ) : null}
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

      {state.faq ? (
        <Modal
          title={state.faq.id ? 'Edit this answer' : 'Add an answer'}
          onClose={() => dispatch({ type: 'faqClosed' })}
        >
          <div className="space-y-3">
            <Field label="Question">
              {(id) => (
                <Input
                  id={id}
                  value={state.faq?.question ?? ''}
                  maxLength={200}
                  onChange={(event) =>
                    dispatch({ type: 'faqEdited', field: 'question', value: event.target.value })
                  }
                />
              )}
            </Field>
            <Field label="Answer">
              {(id) => (
                <Textarea
                  id={id}
                  rows={4}
                  value={state.faq?.answer ?? ''}
                  onChange={(event) =>
                    dispatch({ type: 'faqEdited', field: 'answer', value: event.target.value })
                  }
                />
              )}
            </Field>
            {screen.error ? <Notice tone="error">{screen.error}</Notice> : null}
            <div className={`${BUTTONS} justify-end`}>
              <Button variant="secondary" onClick={() => dispatch({ type: 'faqClosed' })}>
                Cancel
              </Button>
              <Button
                disabled={busy || faqCall(state, project.id) === null}
                onClick={() => void send(faqCall(state, project.id))}
              >
                Save
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function FaqCard({
  faq,
  by,
  keeps,
  busy,
  onEdit,
  onRemove,
}: {
  faq: FaqView;
  by: string;
  keeps: boolean;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const question = faq.question ?? 'This cannot be read right now.';
  return (
    <Card padding="lg" role="region" aria-label={question}>
      <h2 className="font-semibold">{question}</h2>
      <p className="mt-2 whitespace-pre-wrap text-sm">{faq.answer}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="flex-1 text-xs text-gray-500">{by}</span>
        {keeps ? (
          <>
            <Button variant="quiet" size="sm" onClick={onEdit}>
              Edit
            </Button>
            <Button variant="quiet" size="sm" disabled={busy} onClick={onRemove}>
              Remove
            </Button>
          </>
        ) : null}
      </div>
    </Card>
  );
}
