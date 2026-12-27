'use client';

/**
 * A project's Plan: its milestones in order, each with the deliverables
 * under it — whose each is, when it is due and how far along. Whoever
 * changes the plan edits it in place and moves milestones and
 * deliverables a step earlier or later; a contributor moves their own
 * deliverables along and may take one nobody has; everyone else reads.
 * A milestone dated before one that comes earlier says so, quietly: the
 * order is the plan's to keep.
 */

import PersonFace from '@/components/person-face';
import Link from 'next/link';
import { Icon, ICONS } from '@/components/icons';
import { Badge, Button, Card, IconButton, Select, type BadgeTone } from '@renkei/ui';
import {
  dayDistance,
  dayLabel,
  doneCount,
  milestoneProgress,
  outOfOrder,
  shortDay,
  type DeliverableView,
  type MilestoneProgress,
  type MilestoneView,
} from '@/lib/projects/plan';
import { isDeliverableStatus, STATUS_LABEL } from '@/lib/projects/roles';
import { StatusBadge } from './bits';
import {
  calls,
  deliverableOffers,
  movesAt,
  offers,
  ownerOf,
  statusPick,
  type Moves,
} from './project-screen.model';
import type { TabProps } from './project-screen';

/** A deliverable's row: four columns from a tablet up, name then the rest on a phone. */
const ROW =
  'grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 sm:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_5.5rem_8rem] [&>:first-child]:col-span-3 sm:[&>:first-child]:col-span-1';

const PROGRESS: Record<MilestoneProgress, { label: string; tone: BadgeTone }> = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'blue' },
  blocked: { label: 'Blocked', tone: 'red' },
  done: { label: 'Done', tone: 'green' },
};

export default function PlanTab(props: TabProps) {
  const { state, dispatch } = props;
  const { project } = state;
  const may = offers(project);
  const early = outOfOrder(project.milestones);

  return (
    <div className="space-y-4">
      {may.plan ? (
        <div className="flex justify-end">
          <Button
            variant="secondary"
            onClick={() =>
              dispatch({ type: 'opened', form: { kind: 'milestone', name: '', dueDate: '' } })
            }
          >
            Add a milestone
          </Button>
        </div>
      ) : null}
      {project.milestones.length === 0 ? (
        <Card padding="lg" className="text-center text-sm text-gray-600 dark:text-gray-400">
          {may.plan
            ? 'No milestones yet. Add the first one to say what done looks like.'
            : 'The plan has no milestones yet.'}
        </Card>
      ) : (
        project.milestones.map((milestone, index) => (
          <MilestoneCard
            key={milestone.id}
            milestone={milestone}
            number={index + 1}
            moves={movesAt(index, project.milestones.length)}
            dueBefore={early.get(milestone.id) ?? null}
            {...props}
          />
        ))
      )}
    </div>
  );
}

/** A step earlier and a step later, for whoever changes the plan. */
function MoveButtons({
  name,
  moves,
  busy,
  move,
}: {
  name: string;
  moves: Moves;
  busy: boolean;
  move: (position: number) => void;
}) {
  const step = (label: string, position: number | null, icon: string) => (
    <IconButton
      size="sm"
      label={`Move ${name} ${label}`}
      disabled={busy || position === null}
      onClick={() => (position === null ? undefined : move(position))}
    >
      <Icon path={icon} className="h-4 w-4" />
    </IconButton>
  );
  return (
    <span className="inline-flex gap-1">
      {step('earlier', moves.earlier, ICONS.arrowUp)}
      {step('later', moves.later, ICONS.arrowDown)}
    </span>
  );
}

function MilestoneCard({
  milestone,
  number,
  moves,
  dueBefore,
  state,
  dispatch,
  act,
  today,
}: Omit<TabProps, 'reread'> & {
  milestone: MilestoneView;
  number: number;
  moves: Moves;
  /** The milestone earlier in the plan that this one is due before; null when it is in order. */
  dueBefore: string | null;
}) {
  const { project } = state;
  const may = offers(project);
  const to = calls(project.id);
  const stage = milestoneProgress(milestone);
  const work = doneCount(milestone.deliverables);
  const facts = [
    milestone.doneOn
      ? `Done ${shortDay(milestone.doneOn, today)}`
      : milestone.dueDate
        ? `${dayLabel(milestone.dueDate, today)} · ${dayDistance(milestone.dueDate, today)}`
        : 'No date yet',
    work.total === 0
      ? 'No deliverables yet'
      : `${work.done} of ${work.total} ${work.total === 1 ? 'deliverable' : 'deliverables'} done`,
  ];

  return (
    <Card padding="lg" aria-label={milestone.name} role="region">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
            stage === 'done'
              ? 'bg-green-600 text-white'
              : stage === 'in_progress'
                ? 'bg-blue-600 text-white'
                : stage === 'blocked'
                  ? 'bg-red-600 text-white'
                  : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
          }`}
        >
          {stage === 'done' ? <Icon path={ICONS.check} className="h-4 w-4" /> : number}
        </span>
        <div className="min-w-[60%] flex-1 sm:min-w-0">
          <h2 className="font-semibold">{milestone.name}</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">{facts.join(' · ')}</p>
        </div>
        <Badge tone={PROGRESS[stage].tone}>{PROGRESS[stage].label}</Badge>
        {may.plan ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={state.busy}
              onClick={() => void act(to.milestoneDone(milestone.id, !milestone.doneOn))}
            >
              {milestone.doneOn ? 'Open again' : 'Mark done'}
            </Button>
            <IconButton
              size="sm"
              label={`Edit ${milestone.name}`}
              onClick={() =>
                dispatch({
                  type: 'opened',
                  form: {
                    kind: 'editMilestone',
                    id: milestone.id,
                    name: milestone.name,
                    dueDate: milestone.dueDate ?? '',
                  },
                })
              }
            >
              <Icon path={ICONS.pencil} className="h-4 w-4" />
            </IconButton>
            <MoveButtons
              name={milestone.name}
              moves={moves}
              busy={state.busy}
              move={(position) => void act(to.moveMilestone(milestone.id, position))}
            />
          </>
        ) : null}
      </div>
      {dueBefore ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <Icon path={ICONS.warning} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Due before {dueBefore}, which comes earlier in the plan.
        </p>
      ) : null}

      {milestone.deliverables.length > 0 ? (
        <div className="mt-4">
          <div
            aria-hidden="true"
            className={`${ROW} hidden border-b border-gray-200 pb-2 text-xs font-medium text-gray-500 sm:grid dark:border-gray-800`}
          >
            <span>Deliverable</span>
            <span>Who</span>
            <span>Due</span>
            <span>Status</span>
          </div>
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {milestone.deliverables.map((deliverable, index) => (
              <DeliverableRow
                key={deliverable.id}
                deliverable={deliverable}
                milestoneId={milestone.id}
                moves={movesAt(index, milestone.deliverables.length)}
                state={state}
                dispatch={dispatch}
                act={act}
                today={today}
              />
            ))}
          </ul>
        </div>
      ) : null}

      {may.plan ? (
        <button
          type="button"
          onClick={() =>
            dispatch({
              type: 'opened',
              form: {
                kind: 'deliverable',
                milestoneId: milestone.id,
                name: '',
                ownerSubject: '',
                dueDate: '',
                startDate: '',
              },
            })
          }
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          <Icon path={ICONS.plus} className="h-4 w-4" />
          Add a deliverable
          <span className="sr-only"> to {milestone.name}</span>
        </button>
      ) : null}
    </Card>
  );
}

function DeliverableRow({
  deliverable,
  milestoneId,
  moves,
  state,
  dispatch,
  act,
  today,
}: Omit<TabProps, 'reread'> & {
  deliverable: DeliverableView;
  milestoneId: string;
  moves: Moves;
}) {
  const { project, me, busy } = state;
  const may = offers(project);
  const mine = deliverableOffers(project, me, deliverable);
  const owner = ownerOf(project, deliverable);
  const to = calls(project.id);
  const change = (patch: Record<string, unknown>) =>
    void act(to.deliverable(deliverable.id, patch));
  /** Blocked asks what is in the way first; any other status is sent as picked. */
  const pick = (status: string) => {
    if (!isDeliverableStatus(status)) return;
    const picked = statusPick(project.id, deliverable, status);
    if ('open' in picked) dispatch({ type: 'opened', form: picked.open });
    else void act(picked.call);
  };
  const edit = () =>
    dispatch({
      type: 'opened',
      form: {
        kind: 'editDeliverable',
        id: deliverable.id,
        milestoneId,
        name: deliverable.name,
        ownerSubject: deliverable.ownerSubject ?? '',
        dueDate: deliverable.dueDate ?? '',
        startDate: deliverable.startDate ?? '',
      },
    });

  return (
    <li aria-label={deliverable.name} className={`${ROW} items-center gap-y-1.5 py-2.5 text-sm`}>
      <span className="font-medium">
        <Link
          href={`/projects/${project.id}/deliverables/${deliverable.id}`}
          className="hover:underline"
        >
          {deliverable.name}
        </Link>
        {may.plan ? (
          <button
            type="button"
            onClick={edit}
            className="ml-2 text-xs font-normal text-blue-600 hover:underline dark:text-blue-400"
          >
            Edit<span className="sr-only"> {deliverable.name}</span>
          </button>
        ) : null}
        {deliverable.tickets.length > 0 ? (
          <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
            {deliverable.tickets.map((key) => (
              <Badge key={key} size="xs" variant="outline">
                {key}
              </Badge>
            ))}
          </span>
        ) : null}
        {may.plan && (moves.earlier !== null || moves.later !== null) ? (
          <span className="ml-2 align-middle">
            <MoveButtons
              name={deliverable.name}
              moves={moves}
              busy={busy}
              move={(position) => void act(to.moveDeliverable(deliverable.id, position))}
            />
          </span>
        ) : null}
        {deliverable.status === 'blocked' && deliverable.blockedReason ? (
          <span className="block text-xs font-normal text-red-700 dark:text-red-400">
            In the way: {deliverable.blockedReason}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        {owner ? (
          <>
            <PersonFace subject={owner.subject} name={owner.name} size="sm" />
            <span className="truncate">{owner.name}</span>
          </>
        ) : (
          <>
            <span className="font-medium text-amber-700 dark:text-amber-400">No owner</span>
            {may.plan ? (
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'opened',
                    form: {
                      kind: 'assign',
                      id: deliverable.id,
                      name: deliverable.name,
                      ownerSubject: '',
                    },
                  })
                }
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Assign<span className="sr-only"> {deliverable.name}</span>
              </button>
            ) : mine.take ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => change({ ownerSubject: me })}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Take it
              </button>
            ) : null}
          </>
        )}
      </span>
      <span className="whitespace-nowrap text-gray-600 dark:text-gray-400">
        {deliverable.dueDate ? shortDay(deliverable.dueDate, today) : '—'}
      </span>
      <span>
        {mine.statuses.length > 0 ? (
          <Select
            uiSize="xs"
            aria-label={`How far along ${deliverable.name} is`}
            value={deliverable.status}
            disabled={busy}
            onChange={(event) => pick(event.target.value)}
            className="w-auto"
          >
            {mine.statuses.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </Select>
        ) : (
          <StatusBadge status={deliverable.status} />
        )}
      </span>
    </li>
  );
}
