'use client';

/**
 * A project's Overview: where things stand in a few sentences read off
 * the plan, the milestones as a line from first to last, what wants
 * someone's eye today, what is waiting on the person looking, and who
 * is on it.
 */

import Link from 'next/link';
import { Icon, ICONS } from '@/components/icons';
import { Button, buttonClass, Card } from '@renkei/ui';
import {
  attention,
  dayDistance,
  dayLabel,
  doneCount,
  nextMilestone,
  shortDay,
  standing,
  type Attention,
  type MilestoneView,
  type ProjectView,
} from '@/lib/projects/plan';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { waitingOn } from '@/lib/projects/sign-off';
import { postedUpdates } from '@/lib/projects/updates';
import { openRisks } from '@/lib/projects/risks';
import { ProgressBar, RiskLevelBadge } from './bits';
import { membersByRole, offers } from './project-screen.model';
import TimelineCard from './timeline-card';
import type { TabProps } from './project-screen';

const EYEBROW = 'text-xs font-semibold tracking-wide text-gray-500 uppercase';
const LINK = 'text-sm font-medium text-blue-600 hover:underline dark:text-blue-400';

export default function OverviewTab({ state, today, dispatch }: TabProps) {
  const { project } = state;
  const next = nextMilestone(project);
  const items = attention(project, today);
  const plan = `/projects/${project.id}?tab=plan`;
  const waiting = waitingOn(project, state.me);
  const latest = postedUpdates(project.updates)[0] ?? null;
  const risks = openRisks(project.risks);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card padding="lg">
          <p className={EYEBROW}>Where things stand</p>
          <p className="mt-2 text-lg leading-relaxed">{standing(project, today)}</p>
          {project.goal ? (
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{project.goal}</p>
          ) : null}
        </Card>

        {latest ? (
          <Card padding="lg">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={EYEBROW}>Latest update</p>
              <Link href={`/projects/${project.id}?tab=updates`} className={LINK}>
                All updates
              </Link>
            </div>
            <p className="mt-2 line-clamp-6 whitespace-pre-wrap text-sm leading-relaxed">
              {latest.text ?? 'This update cannot be read right now.'}
            </p>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              Posted {shortDay((latest.postedAt ?? latest.createdAt).slice(0, 10), today)}
            </p>
          </Card>
        ) : null}

        {project.milestones.length > 0 ? (
          <Card padding="lg">
            <ol className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-x-6 gap-y-4">
              {project.milestones.map((milestone) => (
                <MilestoneStop
                  key={milestone.id}
                  milestone={milestone}
                  next={milestone.id === next?.id}
                  today={today}
                />
              ))}
            </ol>
          </Card>
        ) : null}

        <TimelineCard
          project={project}
          today={today}
          onColour={
            offers(project).plan
              ? (row) =>
                  dispatch({
                    type: 'opened',
                    form: {
                      kind: 'milestoneColour',
                      id: row.id,
                      name: row.name,
                      color: row.picked,
                    },
                  })
              : undefined
          }
        />

        {waiting.length > 0 ? (
          <Card padding="lg" title="Waiting on you">
            <ul className="divide-y divide-gray-200 dark:divide-gray-800">
              {waiting.map((item) => (
                <li
                  key={`${item.kind}-${item.deliverableId}`}
                  className="flex items-center gap-3 py-2.5 text-sm"
                >
                  <span className="flex-1">{item.text}</span>
                  <Link
                    href={
                      item.deliverableId
                        ? `/projects/${project.id}/deliverables/${item.deliverableId}`
                        : `/projects/${project.id}?tab=${item.kind === 'requests_to_answer' ? 'asks' : 'charter'}`
                    }
                    className={buttonClass('secondary', 'sm')}
                  >
                    {item.kind === 'no_charter' ? 'Write it' : 'Open'}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card padding="lg" title="Needs attention">
          {items.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">Nothing right now.</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-800">
              {items.map((item) => {
                const { deliverableId } = item;
                return (
                  <li
                    key={`${item.kind}-${item.deliverableId ?? item.milestoneId}`}
                    className="flex items-center gap-3 py-2.5 text-sm"
                  >
                    <Icon path={ICONS.flag} className="h-4 w-4 shrink-0 text-amber-600" />
                    <span className="flex-1">
                      <strong className="font-semibold">{item.name}</strong>{' '}
                      {attentionLine(item, today)}
                    </span>
                    {item.kind === 'no_owner' && deliverableId && offers(project).plan ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          dispatch({
                            type: 'opened',
                            form: {
                              kind: 'assign',
                              id: deliverableId,
                              name: item.name,
                              ownerSubject: '',
                            },
                          })
                        }
                      >
                        Assign<span className="sr-only"> {item.name}</span>
                      </Button>
                    ) : (
                      <Link href={plan} className={buttonClass('secondary', 'sm')}>
                        Open
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {risks.length > 0 ? (
          <Card padding="lg">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={EYEBROW}>Open risks</p>
              <Link href={`/projects/${project.id}?tab=risks`} className={LINK}>
                All risks
              </Link>
            </div>
            <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-800">
              {risks.slice(0, 3).map((risk) => (
                <li key={risk.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <RiskLevelBadge risk={risk} />
                  <span className="min-w-0 flex-1">
                    {risk.title ?? 'This risk cannot be read right now.'}
                  </span>
                </li>
              ))}
            </ul>
            {risks.length > 3 ? (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                and {risks.length - 3} more
              </p>
            ) : null}
          </Card>
        ) : null}
      </div>

      <div className="space-y-4">
        <Card padding="lg">
          <p className={EYEBROW}>Next milestone</p>
          {next ? (
            <NextMilestone milestone={next} today={today} />
          ) : (
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              {project.milestones.length > 0 ? 'Every milestone is done.' : 'No milestones yet.'}
            </p>
          )}
          <Link href={plan} className={`${LINK} mt-3 inline-block`}>
            See the plan
          </Link>
        </Card>
        <Card padding="lg">
          <p className={EYEBROW}>Who is on it</p>
          <WhoIsOnIt project={project} />
          <Link href={`/projects/${project.id}?tab=people`} className={`${LINK} mt-3 inline-block`}>
            People and roles
          </Link>
        </Card>
      </div>
    </div>
  );
}

function attentionLine(item: Attention, today: string): string {
  if (item.kind === 'blocked' || !item.dueDate) return 'is blocked.';
  const when = dayDistance(item.dueDate, today);
  if (item.kind === 'no_owner') return `has no owner and is due ${when}.`;
  return `was due ${dayLabel(item.dueDate, today)} (${when}).`;
}

function MilestoneStop({
  milestone,
  next,
  today,
}: {
  milestone: MilestoneView;
  next: boolean;
  today: string;
}) {
  const dot = milestone.doneOn
    ? 'bg-green-600 text-white'
    : next
      ? 'bg-blue-600 text-white'
      : 'bg-gray-200 text-gray-500 dark:bg-gray-800';
  return (
    <li>
      <span className="flex items-center gap-2">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${dot}`}>
          {milestone.doneOn ? (
            <Icon path={ICONS.check} className="h-3.5 w-3.5" />
          ) : next ? (
            <Icon path={ICONS.flag} className="h-3.5 w-3.5" />
          ) : null}
        </span>
        <span
          className={`h-0.5 flex-1 rounded-sm ${milestone.doneOn ? 'bg-green-600' : 'bg-gray-200 dark:bg-gray-800'}`}
        />
      </span>
      <span className="mt-2 block text-sm font-medium">{milestone.name}</span>
      <span className="block text-xs text-gray-500 dark:text-gray-400">
        {milestone.doneOn
          ? `Done ${shortDay(milestone.doneOn, today)}`
          : milestone.dueDate
            ? `${shortDay(milestone.dueDate, today)}${next ? ' · next' : ''}`
            : next
              ? 'Next'
              : 'No date yet'}
      </span>
    </li>
  );
}

function NextMilestone({ milestone, today }: { milestone: MilestoneView; today: string }) {
  const work = doneCount(milestone.deliverables);
  return (
    <>
      <p className="mt-2 font-semibold">{milestone.name}</p>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {milestone.dueDate
          ? `${dayLabel(milestone.dueDate, today)} · ${dayDistance(milestone.dueDate, today)}`
          : 'No date yet'}
      </p>
      {work.total > 0 ? (
        <>
          <div className="mt-3">
            <ProgressBar
              value={work.done / work.total}
              label={`${milestone.name}: deliverables done`}
            />
          </div>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            {work.done} of {work.total} {work.total === 1 ? 'deliverable' : 'deliverables'} done
          </p>
        </>
      ) : null}
    </>
  );
}

function WhoIsOnIt({ project }: { project: ProjectView }) {
  return (
    <dl className="mt-2 space-y-1 text-sm">
      {membersByRole(project)
        .filter((group) => group.members.length > 0)
        .map((group) => (
          <div key={group.role} className="flex gap-1.5">
            <dt className="text-gray-500 dark:text-gray-400">
              {group.role === 'manager' ? 'Runs it' : ROLE_LABEL[group.role]}
              {group.members.length > 1 && group.role !== 'manager' ? 's' : ''} ·
            </dt>
            <dd className="min-w-0 flex-1">
              {group.members.length <= 2
                ? group.members.map((member) => member.name).join(', ')
                : `${group.members.length} people`}
            </dd>
          </div>
        ))}
    </dl>
  );
}
