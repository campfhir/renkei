'use client';

/**
 * One deliverable: what done looks like for it, whose it is and who
 * signs it off, and the step it is waiting for. Its owner hands it in
 * for a look; whoever signs work off makes it done or sends it back
 * with a note. What each person is offered is project-screen.model.ts's.
 */

import Link from 'next/link';
import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import { Button, Card, Notice, Select } from '@renkei/ui';
import { dayLabel, shortDay, type ProjectView } from '@/lib/projects/plan';
import { signerNames } from '@/lib/projects/sign-off';
import { risksOn } from '@/lib/projects/risks';
import { RiskLevelBadge, StatusBadge } from './bits';
import BotWork from './bot-work';
import ProjectForms from './project-forms';
import { useProjectScreen } from './project-screen';
import TicketsCard from './tickets-card';
import { tiesTickets } from './tickets-card.model';
import {
  asOffered,
  calls,
  deliverableOffers,
  findDeliverable,
  helperOffers,
  offers,
  ownerOf,
  statusPick,
} from './project-screen.model';

const LINK = 'text-blue-600 hover:underline dark:text-blue-400';
const MUTED = 'text-sm text-gray-600 dark:text-gray-400';

export default function DeliverableScreen({
  project: loaded,
  deliverableId,
  me,
  today,
}: {
  project: ProjectView;
  deliverableId: string;
  me: string;
  today: string;
}) {
  const live = useProjectScreen(loaded, me, today);
  // A project that ended is offered to everyone as something to read.
  const screen = { ...live, state: { ...live.state, project: asOffered(live.state.project) } };
  const { state, dispatch, act } = screen;
  const { project, busy } = state;
  const found = findDeliverable(project, deliverableId);
  const home = `/projects/${project.id}?tab=plan`;

  if (!found) {
    return (
      <div className="p-4">
        <Notice>
          This deliverable is no longer on the plan.{' '}
          <Link href={home} className={LINK}>
            Back to the plan
          </Link>
        </Notice>
      </div>
    );
  }

  const { deliverable, milestone } = found;
  const may = deliverableOffers(project, me, deliverable);
  const owner = ownerOf(project, deliverable);
  const bot = helperOffers(project, me, deliverable);
  const signers = signerNames(project.members);
  const nameOf = (subject: string | null) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const to = calls(project.id);
  const change = (patch: Record<string, unknown>) =>
    void act(to.deliverable(deliverable.id, patch));
  const on = (iso: string) => shortDay(iso.slice(0, 10), today);
  const risks = risksOn(project.risks, deliverable.id, milestone.id);
  const block = () => {
    const picked = statusPick(project.id, deliverable, 'blocked');
    if ('open' in picked) dispatch({ type: 'opened', form: picked.open });
  };
  const sentBack =
    deliverable.reviewNote !== null &&
    deliverable.status !== 'done' &&
    deliverable.status !== 'in_review';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="border-b border-gray-200 px-4 py-3 dark:border-gray-800">
        <p className="text-sm">
          <Link href="/projects" className={LINK}>
            Projects
          </Link>
          <span className="text-gray-400"> / </span>
          <Link href={`/projects/${project.id}`} className={LINK}>
            {project.name}
          </Link>
          <span className="text-gray-400"> / </span>
          <Link href={home} className={LINK}>
            {milestone.name}
          </Link>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-xl font-semibold">{deliverable.name}</h1>
          <StatusBadge status={deliverable.status} />
          <span className="flex-1" />
          {deliverable.dueDate ? (
            <span className={MUTED}>Due {dayLabel(deliverable.dueDate, today)}</span>
          ) : null}
          {offers(project).plan ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                dispatch({
                  type: 'opened',
                  form: {
                    kind: 'editDeliverable',
                    id: deliverable.id,
                    milestoneId: milestone.id,
                    name: deliverable.name,
                    ownerSubject: deliverable.ownerSubject ?? '',
                    dueDate: deliverable.dueDate ?? '',
                  },
                })
              }
            >
              Edit
            </Button>
          ) : null}
        </div>
      </header>

      <div className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {state.error && !state.form ? <Notice tone="error">{state.error}</Notice> : null}
          {project.locked ? <Notice tone="warning">{project.locked}</Notice> : null}
          {risks.length > 0 ? (
            <Notice tone="warning">
              <p className="font-medium">
                {risks.length === 1 ? 'An open risk touches this' : 'Open risks touch this'}
              </p>
              <ul className="mt-1 space-y-1">
                {risks.map((risk) => (
                  <li key={risk.id} className="flex items-center gap-2">
                    <RiskLevelBadge risk={risk} />
                    <span>{risk.title ?? 'This risk cannot be read right now.'}</span>
                  </li>
                ))}
              </ul>
              <Link href={`/projects/${project.id}?tab=risks`} className={LINK}>
                Open risks
              </Link>
            </Notice>
          ) : null}
          {deliverable.status === 'blocked' ? (
            <Notice tone="error">
              <p className="font-medium">Blocked</p>
              <p>{deliverable.blockedReason ?? 'What is in the way cannot be read right now.'}</p>
              {may.unblock || may.block ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {may.unblock ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => change({ status: 'in_progress' })}
                    >
                      It can move again
                    </Button>
                  ) : null}
                  {may.block && !project.locked ? (
                    <Button variant="quiet" size="sm" onClick={block}>
                      Change the reason
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </Notice>
          ) : may.block && !project.locked ? (
            <div className="flex justify-end">
              <Button variant="quiet" size="sm" onClick={block}>
                Mark as blocked
              </Button>
            </div>
          ) : null}

          <Card
            padding="lg"
            title="What done looks like"
            actions={
              may.doneWhen && !project.locked ? (
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() =>
                    dispatch({
                      type: 'opened',
                      form: {
                        kind: 'doneWhen',
                        id: deliverable.id,
                        name: deliverable.name,
                        lines: deliverable.doneWhen.map((item) => item.text).join('\n'),
                      },
                    })
                  }
                >
                  {deliverable.doneWhen.length > 0 ? 'Edit list' : 'Write the list'}
                </Button>
              ) : undefined
            }
          >
            {deliverable.doneWhen.length === 0 ? (
              <p className={MUTED}>
                Nothing written yet. A short list here tells whoever signs this off what to hold it
                to.
              </p>
            ) : (
              <ul className="space-y-2">
                {deliverable.doneWhen.map((item) => (
                  <li key={item.text}>
                    <label className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 rounded-sm border-gray-300 text-green-700"
                        checked={item.met}
                        disabled={!may.doneWhen || busy}
                        onChange={(event) =>
                          change({
                            doneWhen: deliverable.doneWhen.map((other) =>
                              other.text === item.text
                                ? { ...other, met: event.target.checked }
                                : other
                            ),
                          })
                        }
                      />
                      <span>{item.text}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Step
            tone={
              deliverable.status === 'done'
                ? 'done'
                : deliverable.status === 'in_review' || sentBack
                  ? 'waiting'
                  : 'plain'
            }
            title={
              deliverable.status === 'done'
                ? `Signed off${deliverable.reviewedBy ? ` by ${nameOf(deliverable.reviewedBy)}` : ''}${deliverable.reviewedAt ? ` · ${on(deliverable.reviewedAt)}` : ''}`
                : deliverable.status === 'in_review'
                  ? may.review
                    ? 'Ready for you to sign off'
                    : `Waiting for ${signers} to sign off`
                  : sentBack
                    ? `Sent back by ${nameOf(deliverable.reviewedBy)}`
                    : 'Not handed in yet'
            }
            line={
              deliverable.status === 'done'
                ? 'This counts as done on the plan.'
                : deliverable.status === 'in_review'
                  ? may.review
                    ? 'Sign it off to make it done, or send it back and say what is missing.'
                    : `Handed in${deliverable.handedInAt ? ` ${on(deliverable.handedInAt)}` : ''}. It is done when it is signed off.`
                  : sentBack
                    ? deliverable.reviewNote
                    : `When it is ready, hand it in: ${signers} signs it off, and that makes it done.`
            }
          >
            {may.review ? (
              <>
                <Button disabled={busy} onClick={() => change({ status: 'done' })}>
                  <span className="inline-flex items-center gap-1.5">
                    <Icon path={ICONS.check} className="h-4 w-4" />
                    Sign off
                  </span>
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy || project.locked !== null}
                  onClick={() =>
                    dispatch({
                      type: 'opened',
                      form: {
                        kind: 'sendBack',
                        id: deliverable.id,
                        name: deliverable.name,
                        note: '',
                      },
                    })
                  }
                >
                  Send back with a note
                </Button>
              </>
            ) : null}
            {may.handIn ? (
              <Button disabled={busy} onClick={() => change({ status: 'in_review' })}>
                {sentBack ? 'Hand in again' : 'Hand in for a look'}
              </Button>
            ) : null}
            {may.take ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => change({ ownerSubject: me })}
              >
                Take it
              </Button>
            ) : null}
          </Step>

          <BotWork
            projectId={project.id}
            deliverableId={deliverable.id}
            helper={bot.helper}
            askRefusal={bot.askRefusal}
            nameOf={nameOf}
            today={today}
          />
        </div>

        <div className="space-y-4 self-start">
          <Card padding="lg" title="Details">
            <dl className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
              <Detail label="Milestone">{milestone.name}</Detail>
              <Detail label="Due">
                {deliverable.dueDate ? dayLabel(deliverable.dueDate, today) : 'No date yet'}
              </Detail>
              <Detail label="Owner">
                {owner ? (
                  <span className="flex items-center gap-2">
                    <PersonFace subject={owner.subject} name={owner.name} size="sm" />
                    {owner.name}
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">No owner</span>
                )}
              </Detail>
              <Detail label="Signs off">{signers}</Detail>
              {bot.helper || bot.options.length > 0 ? (
                <Detail label="Handed to">
                  {bot.options.length > 0 ? (
                    <Select
                      uiSize="sm"
                      aria-label="Bot doing this work"
                      value={deliverable.helperAgentId ?? ''}
                      disabled={busy}
                      onChange={(event) => change({ helper: event.target.value || null })}
                    >
                      <option value="">Nobody, I am doing it</option>
                      {bot.options.map((option) => (
                        <option key={option.agentId} value={option.agentId}>
                          {option.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <Icon path={ICONS.agent} className="h-4 w-4" />
                      {bot.helper?.name}
                    </span>
                  )}
                </Detail>
              ) : null}
            </dl>
          </Card>
          <TicketsCard
            projectId={project.id}
            deliverableId={deliverable.id}
            mayTie={tiesTickets(project, me, deliverable)}
          />
        </div>
      </div>
      <ProjectForms {...screen} />
    </div>
  );
}

const STEP_TONE = {
  plain: 'border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900',
  waiting: 'border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-950/30',
  done: 'border-green-300 bg-green-50 dark:border-green-700/60 dark:bg-green-950/30',
};

/** The step a deliverable is at, with the presses that move it on. */
function Step({
  tone,
  title,
  line,
  children,
}: {
  tone: keyof typeof STEP_TONE;
  title: string;
  line: string | null;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label="Sign-off"
      className={`flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border p-4 ${STEP_TONE[tone]}`}
    >
      <div className="min-w-[12rem] flex-1">
        <h2 className="font-semibold">{title}</h2>
        {line ? <p className="mt-0.5 text-sm text-gray-700 dark:text-gray-300">{line}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2 [&>button]:whitespace-nowrap">{children}</div>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}
