'use client';

/**
 * A project's Risks tab: what could go wrong, the highest first, each
 * with the two answers its level came from, what it touches, what is
 * being done and who is watching. What each press sends is
 * risks-tab.model.ts's.
 */

import { useReducer } from 'react';
import Modal from '@/components/modal';
import PersonFace from '@/components/person-face';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  MultiSelect,
  Notice,
  Select,
  Textarea,
} from '@renkei/ui';
import { shortDay } from '@/lib/projects/plan';
import {
  holdingUp,
  levelLine,
  LIKELIHOOD_LABEL,
  madeOf,
  RISK_NOTE_MAX_CHARS,
  RISK_SCALE,
  RISK_TITLE_MAX_CHARS,
  riskLevel,
  SEVERITY_LABEL,
  SEVERITY_MEANS,
  touches,
  type RiskScale,
  type RiskView,
} from '@/lib/projects/risks';
import { DialogFooter } from '../../chat/_components/chat-nav';
import { RiskLevelBadge } from './bits';
import { choiceChip } from './choice-chip';
import { ownerOptions, type Call } from './project-screen.model';
import type { TabProps } from './project-screen';
import {
  initRisks,
  removeCall,
  reopenCall,
  resolveCall,
  riskOffers,
  risksReducer,
  saveCall,
  shownRisks,
  tieOptions,
  type RiskForm,
  type RisksAction,
} from './risks-tab.model';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';
const BUTTONS = 'flex flex-wrap gap-2 [&>button]:whitespace-nowrap';

export default function RisksTab({ state: screen, act, today }: TabProps) {
  const { project, me, busy } = screen;
  const [state, dispatch] = useReducer(risksReducer, undefined, initRisks);
  const may = riskOffers(project);
  const shown = shownRisks(state, project);
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const on = (instant: string) => shortDay(instant.slice(0, 10), today);

  const send = async (call: Call | null) => {
    if (call && (await act(call))) dispatch({ type: 'saved' });
  };

  return (
    <div className="space-y-4">
      {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={state.shelf === 'open'}
          className={choiceChip(state.shelf === 'open')}
          onClick={() => dispatch({ type: 'shelfChosen', shelf: 'open' })}
        >
          Open · {shown.open}
        </button>
        <button
          type="button"
          aria-pressed={state.shelf === 'resolved'}
          className={choiceChip(state.shelf === 'resolved')}
          onClick={() => dispatch({ type: 'shelfChosen', shelf: 'resolved' })}
        >
          Resolved · {shown.resolved}
        </button>
        <span className="flex-1" />
        {may.change && !project.locked ? (
          <Button variant="secondary" onClick={() => dispatch({ type: 'addOpened', watcher: me })}>
            Add a risk
          </Button>
        ) : null}
      </div>

      {shown.risks.length === 0 ? (
        <Card padding="lg" className={`text-center ${MUTED}`}>
          {state.shelf === 'resolved'
            ? 'No risk has been resolved yet.'
            : may.change
              ? 'No open risks. Add one when something could get in the way, before it does.'
              : 'No open risks.'}
        </Card>
      ) : (
        <ul className="space-y-4">
          {shown.risks.map((risk) => (
            <li key={risk.id}>
              <RiskCard
                risk={risk}
                touching={touches(risk, project.milestones)}
                holding={holdingUp(risk, project.milestones)}
                watcher={risk.ownerSubject ? nameOf(risk.ownerSubject) : null}
                ended={
                  risk.status === 'resolved'
                    ? `Resolved ${risk.resolvedAt ? on(risk.resolvedAt) : ''} by ${nameOf(risk.resolvedBy)}`
                    : null
                }
              >
                {state.resolving?.id === risk.id ? (
                  <div className="space-y-2">
                    <Textarea
                      aria-label="How it ended"
                      placeholder="How did it end?"
                      rows={2}
                      autoFocus
                      maxLength={RISK_NOTE_MAX_CHARS}
                      value={state.resolving.note}
                      onChange={(event) =>
                        dispatch({ type: 'resolveTyped', note: event.target.value })
                      }
                    />
                    <div className={BUTTONS}>
                      <Button
                        size="sm"
                        disabled={busy || resolveCall(state, project) === null}
                        onClick={() => void send(resolveCall(state, project))}
                      >
                        Resolve
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => dispatch({ type: 'closed' })}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : may.change && !project.locked ? (
                  <div className={BUTTONS}>
                    {risk.status === 'open' ? (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => dispatch({ type: 'resolveOpened', id: risk.id })}
                        >
                          Resolve
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => dispatch({ type: 'editOpened', risk })}
                        >
                          Edit
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void send(reopenCall(project, risk.id))}
                      >
                        Open again
                      </Button>
                    )}
                  </div>
                ) : null}
              </RiskCard>
            </li>
          ))}
        </ul>
      )}

      {state.form ? (
        <RiskDialog
          form={state.form}
          dispatch={dispatch}
          busy={busy}
          error={screen.error}
          tieChoices={tieOptions(project.milestones)}
          watchers={ownerOptions(project).map((member) => ({
            subject: member.subject,
            name: member.name,
          }))}
          onSave={() => void send(saveCall(state, project))}
          onRemove={
            state.form.id && may.remove
              ? () => void send(removeCall(project, state.form?.id ?? ''))
              : null
          }
        />
      ) : null}
    </div>
  );
}

function RiskCard({
  risk,
  touching,
  holding,
  watcher,
  ended,
  children,
}: {
  risk: RiskView;
  touching: string[];
  holding: string[];
  watcher: string | null;
  /** "Resolved Dec 20 by Ada", for one that is. */
  ended: string | null;
  children: React.ReactNode;
}) {
  const title = risk.title ?? 'This risk cannot be read right now.';
  return (
    <Card padding="lg" role="region" aria-label={title} className="space-y-2">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <h2 className="min-w-0 flex-1 font-semibold">{title}</h2>
        {ended ? <Badge tone="green">Resolved</Badge> : <RiskLevelBadge risk={risk} />}
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-400">{madeOf(risk)}</p>
      <p className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="text-gray-600 dark:text-gray-400">Touches</span>
        {touching.length === 0 ? (
          <Badge variant="outline">The whole project</Badge>
        ) : (
          touching.map((name) => (
            <Badge key={name} variant="outline">
              {name}
            </Badge>
          ))
        )}
      </p>
      {holding.length > 0 ? (
        <p className="text-sm text-red-700 dark:text-red-400">
          Blocked and touched by this: {holding.join(', ')}
        </p>
      ) : null}
      {risk.plan ? (
        <p className="max-w-prose whitespace-pre-wrap text-sm">
          <span className="text-gray-600 dark:text-gray-400">Doing about it: </span>
          {risk.plan}
        </p>
      ) : null}
      {ended ? (
        <p className="max-w-prose whitespace-pre-wrap text-sm">
          <span className="text-gray-600 dark:text-gray-400">{ended}: </span>
          {risk.resolution ?? 'How it ended cannot be read right now.'}
        </p>
      ) : (
        <p className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
          {risk.ownerSubject && watcher ? (
            <>
              <PersonFace subject={risk.ownerSubject} name={watcher} size="sm" />
              {watcher} is watching it
            </>
          ) : (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              Nobody is watching it
            </span>
          )}
        </p>
      )}
      {children}
    </Card>
  );
}

/** Three answers to one question, one of them pressed. */
function Scale({
  legend,
  labels,
  value,
  onChoose,
}: {
  legend: string;
  labels: Record<RiskScale, string>;
  value: RiskScale | null;
  onChoose: (value: RiskScale) => void;
}) {
  return (
    <div role="radiogroup" aria-label={legend}>
      <span className="mb-1 block text-sm font-medium">{legend}</span>
      <div className="flex flex-wrap gap-2">
        {RISK_SCALE.map((step) => (
          <button
            key={step}
            type="button"
            role="radio"
            aria-checked={value === step}
            className={choiceChip(value === step)}
            onClick={() => onChoose(step)}
          >
            {labels[step]}
          </button>
        ))}
      </div>
    </div>
  );
}

function RiskDialog({
  form,
  dispatch,
  busy,
  error,
  tieChoices,
  watchers,
  onSave,
  onRemove,
}: {
  form: RiskForm;
  dispatch: React.Dispatch<RisksAction>;
  busy: boolean;
  error: string | null;
  tieChoices: { id: string; label: string; note?: string }[];
  watchers: { subject: string; name: string }[];
  onSave: () => void;
  /** Take it off the project; null when that is not offered. */
  onRemove: (() => void) | null;
}) {
  const set =
    (field: 'title' | 'plan' | 'ownerSubject') => (event: { target: { value: string } }) =>
      dispatch({ type: 'fieldChanged', field, value: event.target.value });
  const level =
    form.severity !== null && form.likelihood !== null
      ? riskLevel(form.severity, form.likelihood)
      : null;
  return (
    <Modal
      title={form.id ? 'Edit risk' : 'Add a risk'}
      onClose={() => dispatch({ type: 'closed' })}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
        className="space-y-4"
      >
        <Field label="What could go wrong?">
          {(id) => (
            <Input
              id={id}
              autoFocus
              value={form.title}
              onChange={set('title')}
              maxLength={RISK_TITLE_MAX_CHARS}
              placeholder="Staging environment not ready"
            />
          )}
        </Field>
        <div>
          <Scale
            legend="How bad would it be if it happened?"
            labels={SEVERITY_LABEL}
            value={form.severity}
            onChoose={(value) => dispatch({ type: 'scaleChosen', scale: 'severity', value })}
          />
          {form.severity !== null ? (
            <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
              {SEVERITY_MEANS[form.severity]}
            </p>
          ) : null}
        </div>
        <Scale
          legend="How likely is it?"
          labels={LIKELIHOOD_LABEL}
          value={form.likelihood}
          onChoose={(value) => dispatch({ type: 'scaleChosen', scale: 'likelihood', value })}
        />
        {level && form.severity !== null && form.likelihood !== null ? (
          <p className="flex items-center gap-2 text-sm" aria-live="polite">
            <RiskLevelBadge risk={{ severity: form.severity, likelihood: form.likelihood }} />
            {levelLine(form.severity, form.likelihood)}
          </p>
        ) : null}
        <div>
          <span className="mb-1 block text-sm font-medium">What does it touch?</span>
          <MultiSelect
            label="What it touches"
            options={tieChoices}
            chosen={form.ties}
            onChange={(ties) => dispatch({ type: 'tiesChanged', ties })}
            placeholder="The whole project"
            addHint="Add a milestone or deliverable"
          />
        </div>
        <Field label="What are we doing about it?">
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={form.plan}
              onChange={set('plan')}
              maxLength={RISK_NOTE_MAX_CHARS}
            />
          )}
        </Field>
        <Field label="Who is watching it?">
          {(id) => (
            <Select id={id} value={form.ownerSubject} onChange={set('ownerSubject')}>
              <option value="">Nobody yet</option>
              {watchers.map((member) => (
                <option key={member.subject} value={member.subject}>
                  {member.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {onRemove ? (
          <Button variant="danger" size="sm" disabled={busy} onClick={onRemove}>
            Delete this risk
          </Button>
        ) : null}
        <DialogFooter
          busy={busy}
          error={error}
          label={form.id ? 'Save' : 'Add risk'}
          onCancel={() => dispatch({ type: 'closed' })}
        />
      </form>
    </Modal>
  );
}
