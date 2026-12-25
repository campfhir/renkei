'use client';

/**
 * A project's Decisions tab: what waits to be decided with the votes on
 * it, and the log of what was decided. Who votes, who decides and what
 * each press sends are decisions-tab.model.ts's.
 */

import { useReducer } from 'react';
import Link from 'next/link';
import Modal from '@/components/modal';
import PersonFace from '@/components/person-face';
import {
  Badge,
  Button,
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
  DECISION_RULES,
  DECISION_STATUS_LABEL,
  isDecisionRule,
  RULE_LABEL,
  ruleLine,
  tally,
  tallyLine,
  VOTE_LABEL,
  VOTES,
  type DecisionStatus,
  type DecisionView,
  type Vote,
} from '@/lib/projects/decisions';
import { shortDay } from '@/lib/projects/plan';
import { choiceChip } from './choice-chip';
import {
  carried,
  DECISION_SHELF_LABEL,
  DECISION_SHELVES,
  decisionOffers,
  decisionsReducer,
  formCall,
  formProblem,
  initDecisions,
  mayRaise,
  maySetRules,
  OUTCOME_LABEL,
  shownDecisions,
  voteCall,
  voters,
  withdrawCall,
  type Outcome,
} from './decisions-tab.model';
import type { Call } from './project-screen.model';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';
const LINK = 'text-sm text-blue-600 hover:underline dark:text-blue-400';

const STATUS_TONE: Record<DecisionStatus, BadgeTone> = {
  open: 'amber',
  accepted: 'green',
  rejected: 'red',
  deferred: 'neutral',
  withdrawn: 'neutral',
};

const VOTE_TONE: Record<Vote, BadgeTone> = { for: 'green', against: 'red', abstain: 'neutral' };

export default function DecisionsTab({ state: screen, act, today }: TabProps) {
  const { project, busy, me } = screen;
  const [state, dispatch] = useReducer(decisionsReducer, undefined, initDecisions);
  const shown = shownDecisions(project);
  const list = shown[state.shelf];
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const on = (iso: string) => shortDay(iso.slice(0, 10), today);
  const form = state.form;
  const about =
    form && (form.kind === 'decide' || form.kind === 'voters')
      ? (project.decisions.find((decision) => decision.id === form.decisionId) ?? null)
      : null;
  const met = about ? carried(about, project.members) : true;
  const problem = form ? formProblem(form, met) : null;

  const send = async (call: Call | null) => {
    if (call && (await act(call))) dispatch({ type: 'saved' });
  };
  const edit = (field: string) => (event: { target: { value: string } }) =>
    dispatch({ type: 'edited', field, value: event.target.value });
  const decide = (decision: DecisionView, outcome: Outcome) =>
    dispatch({
      type: 'opened',
      form: {
        kind: 'decide',
        decisionId: decision.id,
        outcome,
        reason: '',
        overrideNote: '',
        until: '',
        name: '',
        milestoneId: project.milestones[0]?.id ?? '',
      },
    });

  return (
    <div className="space-y-4">
      {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        {DECISION_SHELVES.map((shelf) => (
          <button
            key={shelf}
            type="button"
            aria-pressed={state.shelf === shelf}
            className={choiceChip(state.shelf === shelf)}
            onClick={() => dispatch({ type: 'shelfChosen', shelf })}
          >
            {DECISION_SHELF_LABEL[shelf]} · {shown[shelf].length}
          </button>
        ))}
        <span className="flex-1" />
        {maySetRules(project) ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              dispatch({
                type: 'opened',
                form: {
                  kind: 'rules',
                  rule: project.decisionRule,
                  stakeholdersVote: project.stakeholdersVote,
                },
              })
            }
          >
            Rules
          </Button>
        ) : null}
        {mayRaise(project) ? (
          <Button
            size="sm"
            onClick={() =>
              dispatch({
                type: 'opened',
                form: {
                  kind: 'new',
                  title: '',
                  detail: '',
                  stakeholdersVote: project.stakeholdersVote,
                },
              })
            }
          >
            Add a decision
          </Button>
        ) : null}
      </div>

      {list.length === 0 ? (
        <Card padding="lg">
          <p className={MUTED}>
            {state.shelf === 'open' ? 'Nothing is waiting on a decision.' : 'Nothing decided yet.'}
          </p>
        </Card>
      ) : (
        list.map((decision) => {
          const may = decisionOffers(project, me, decision);
          const counts = tally(decision, project.members);
          const title = decision.title ?? 'This decision cannot be read right now.';
          return (
            <Card key={decision.id} padding="lg" role="region" aria-label={title}>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATUS_TONE[decision.status]}>
                    {DECISION_STATUS_LABEL[decision.status]}
                  </Badge>
                  <Badge>{RULE_LABEL[decision.rule]}</Badge>
                  <span className="flex-1" />
                  <span className="text-xs text-gray-500">
                    {nameOf(decision.raisedBy)} · {on(decision.raisedAt)}
                  </span>
                </div>
                <div>
                  <h2 className="font-semibold">{title}</h2>
                  {decision.detail ? (
                    <p className={`${MUTED} mt-1 whitespace-pre-wrap`}>{decision.detail}</p>
                  ) : null}
                </div>

                {decision.status === 'withdrawn' ? null : (
                  <div className="space-y-1 text-sm">
                    <p>
                      <span className="font-medium">Team</span>{' '}
                      <span className="text-gray-600 dark:text-gray-400">
                        {tallyLine(counts.team)}
                      </span>
                    </p>
                    {counts.stakeholders && counts.stakeholders.of > 0 ? (
                      <p>
                        <span className="font-medium">Stakeholders</span>{' '}
                        <span className="text-gray-600 dark:text-gray-400">
                          {tallyLine(counts.stakeholders)}
                        </span>
                      </p>
                    ) : null}
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {may.votes || may.decide ? (
                        <span className="text-gray-600 dark:text-gray-400">
                          {ruleLine(decision.rule, counts.team)}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className={LINK}
                        onClick={() =>
                          dispatch({
                            type: 'opened',
                            form: { kind: 'voters', decisionId: decision.id },
                          })
                        }
                      >
                        Who voted
                      </button>
                    </p>
                  </div>
                )}

                {decision.status !== 'open' && decision.status !== 'withdrawn' ? (
                  <div className="space-y-1 text-sm">
                    {decision.reason ? (
                      <p className="whitespace-pre-wrap">{decision.reason}</p>
                    ) : null}
                    {decision.overrideNote ? (
                      <p className="whitespace-pre-wrap">
                        <span className="font-medium">Decided against the vote:</span>{' '}
                        {decision.overrideNote}
                      </p>
                    ) : null}
                    <p className="text-gray-600 dark:text-gray-400">
                      {nameOf(decision.decidedBy)}
                      {decision.decidedAt ? ` · ${on(decision.decidedAt)}` : ''}
                      {decision.deferredUntil ? ` · until ${decision.deferredUntil}` : ''}
                      {decision.deliverableId ? (
                        <>
                          {' · '}
                          <Link
                            href={`/projects/${project.id}/deliverables/${decision.deliverableId}`}
                            className={LINK}
                          >
                            See the deliverable
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </div>
                ) : null}

                {may.votes ? (
                  <div
                    role="group"
                    aria-label={may.votes === 'team' ? 'Your vote' : 'Your vote, as a stakeholder'}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span className="text-sm text-gray-600 dark:text-gray-400">Your vote</span>
                    {VOTES.map((vote) => (
                      <button
                        key={vote}
                        type="button"
                        aria-pressed={may.myVote === vote}
                        disabled={busy}
                        className={choiceChip(may.myVote === vote)}
                        onClick={() => void act(voteCall(project.id, decision.id, vote))}
                      >
                        {VOTE_LABEL[vote]}
                      </button>
                    ))}
                  </div>
                ) : null}

                {may.decide || may.withdraw ? (
                  <div className={BUTTONS}>
                    {may.decide ? (
                      <>
                        <Button size="sm" onClick={() => decide(decision, 'accept')}>
                          Accept
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => decide(decision, 'reject')}
                        >
                          Reject
                        </Button>
                        {decision.status === 'open' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => decide(decision, 'defer')}
                          >
                            Defer
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                    {may.withdraw ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={busy}
                        onClick={() => void act(withdrawCall(project.id, decision.id))}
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

      {form?.kind === 'voters' && about ? (
        <Modal
          title="Who voted"
          subtitle={about.title ?? undefined}
          onClose={() => dispatch({ type: 'closed' })}
        >
          <ul className="max-h-96 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-800">
            {voters(about, project.members).map((row) => (
              <li key={row.subject} className="flex items-center gap-3 py-2 text-sm">
                <PersonFace subject={row.subject} name={row.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{row.name}</span>
                  <span className="block text-xs text-gray-500">
                    {row.as === 'team' ? 'Team' : 'Stakeholder'}
                  </span>
                </span>
                {row.vote ? (
                  <Badge tone={VOTE_TONE[row.vote]}>{VOTE_LABEL[row.vote]}</Badge>
                ) : (
                  <span className="text-xs text-gray-500">Not yet</span>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}

      {form?.kind === 'new' ? (
        <Modal title="Add a decision" onClose={() => dispatch({ type: 'closed' })}>
          <div className="space-y-3">
            <Field label="What is to be decided">
              {(id) => (
                <Input
                  id={id}
                  autoFocus
                  maxLength={200}
                  value={form.title}
                  onChange={edit('title')}
                />
              )}
            </Field>
            <Field label="Detail (optional)">
              {(id) => <Textarea id={id} rows={3} value={form.detail} onChange={edit('detail')} />}
            </Field>
            {project.stakeholdersVote ? (
              <StakeholdersSwitch
                checked={form.stakeholdersVote}
                onChange={(value) => dispatch({ type: 'edited', field: 'stakeholdersVote', value })}
              />
            ) : null}
            {screen.error ? <Notice tone="error">{screen.error}</Notice> : null}
            <Foot
              label="Add"
              disabled={busy || problem !== null}
              onCancel={() => dispatch({ type: 'closed' })}
              onSave={() => void send(formCall(state, project.id, met))}
            />
          </div>
        </Modal>
      ) : null}

      {form?.kind === 'rules' ? (
        <Modal title="How this project decides" onClose={() => dispatch({ type: 'closed' })}>
          <div className="space-y-3">
            <Field label="A decision carries by">
              {(id) => (
                <Select
                  id={id}
                  value={form.rule}
                  onChange={(event) => {
                    const rule = event.target.value;
                    if (isDecisionRule(rule))
                      dispatch({ type: 'edited', field: 'rule', value: rule });
                  }}
                >
                  {DECISION_RULES.map((rule) => (
                    <option key={rule} value={rule}>
                      {RULE_LABEL[rule]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <StakeholdersSwitch
              checked={form.stakeholdersVote}
              onChange={(value) => dispatch({ type: 'edited', field: 'stakeholdersVote', value })}
            />
            {screen.error ? <Notice tone="error">{screen.error}</Notice> : null}
            <Foot
              label="Save"
              disabled={busy}
              onCancel={() => dispatch({ type: 'closed' })}
              onSave={() => void send(formCall(state, project.id, met))}
            />
          </div>
        </Modal>
      ) : null}

      {form?.kind === 'decide' && about ? (
        <Modal
          title={OUTCOME_LABEL[form.outcome]}
          subtitle={about.title ?? undefined}
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className="space-y-3">
            {form.outcome === 'accept' && !met ? (
              <>
                <Notice tone="warning">
                  {ruleLine(about.rule, tally(about, project.members).team)}
                </Notice>
                <Field label="Why accept it anyway">
                  {(id) => (
                    <Textarea
                      id={id}
                      rows={2}
                      value={form.overrideNote}
                      onChange={edit('overrideNote')}
                    />
                  )}
                </Field>
              </>
            ) : null}
            <Field label={form.outcome === 'accept' ? 'Note (optional)' : 'Why'}>
              {(id) => <Textarea id={id} rows={3} value={form.reason} onChange={edit('reason')} />}
            </Field>
            {form.outcome === 'defer' ? (
              <Field label="Until (optional)">
                {(id) => (
                  <Input
                    id={id}
                    value={form.until}
                    maxLength={120}
                    placeholder="After the pilot"
                    onChange={edit('until')}
                  />
                )}
              </Field>
            ) : null}
            {form.outcome === 'accept' && project.milestones.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Deliverable (optional)">
                  {(id) => (
                    <Input id={id} value={form.name} maxLength={200} onChange={edit('name')} />
                  )}
                </Field>
                <Field label="Under milestone">
                  {(id) => (
                    <Select id={id} value={form.milestoneId} onChange={edit('milestoneId')}>
                      {project.milestones.map((milestone) => (
                        <option key={milestone.id} value={milestone.id}>
                          {milestone.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
            ) : null}
            {screen.error ? <Notice tone="error">{screen.error}</Notice> : null}
            <Foot
              label={OUTCOME_LABEL[form.outcome]}
              disabled={busy || problem !== null}
              onCancel={() => dispatch({ type: 'closed' })}
              onSave={() => void send(formCall(state, project.id, met))}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function StakeholdersSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <Switch label="Stakeholders vote" checked={checked} onChange={onChange} />
      Stakeholders vote
    </label>
  );
}

function Foot({
  label,
  disabled,
  onCancel,
  onSave,
}: {
  label: string;
  disabled: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div className={`${BUTTONS} justify-end`}>
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button disabled={disabled} onClick={onSave}>
        {label}
      </Button>
    </div>
  );
}
