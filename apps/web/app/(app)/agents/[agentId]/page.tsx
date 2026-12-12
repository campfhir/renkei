import BackLink from '@/components/back-link';
import React from 'react';
import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveAgentAccess, resolveAgentUse } from '@/lib/agents/access-grants';
import { messageHref } from '../agents-list.model';
import { getIdentityDisplay, listIdentities } from '@/lib/identity';
import { isOrganizationBot } from '@renkei/agents';
import { audienceOf } from '@/lib/agents/organization-bots';
import { RUN_STATUSES, listLiveRunCounts, listRunsForOwner } from '@/lib/agents/runs-view';
import { listAgents } from '@/lib/agents/store';
import { parseReviewNotes } from '@/lib/agents/notes';
import { agentMarkdown } from '@/lib/agents/export-markdown';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { isTask } from '@/lib/bots/task-words';
import { Icon, ICONS } from '@/components/icons';
import { triggerSummary } from '@/lib/agents/trigger-summary';
import CollapsibleSection from '@/components/collapsible-section';
import AgentEnabledToggle from '@/components/agent-enabled-toggle';
import AgentUsagePanel from '@/components/agent-usage-panel';
import BotFace from '@/components/bot-face';
import {
  getAgentInvocationCounts,
  getAgentTokenUsage,
  getAgentToolUsage,
  getTokenUsageByModel,
} from '@/lib/agents/agent-usage';
import MemoryPanel from './memory-panel';
import KnowledgePanel from './knowledge-panel';
import InstructionsView from './instructions-view';
import { withoutGiven } from '@/lib/agents/platform-tools';
import ImprovePanel from './improve-panel';
import BotActions from './bot-actions';
import BotTabs from './bot-tabs';
import TasksList from './tasks-list';
import WorksWith from './works-with';
import SharedWithTab from './shared-with-tab';
import OpenToTab from './open-to-tab';
import PermissionsTab from './permissions-tab';
import {
  RECENT_WINDOW,
  TASK_ROWS,
  botStatus,
  canStartByHand,
  messageButton,
  needsOlderTasks,
  tasksView,
  usesOf,
  type BotStatusTone,
} from './bot-page.model';
import { latestOptimization } from '@/lib/agents/optimization-store';
import CoachTarget from '@/components/coach-marks/anchor';
import { badgeClass, buttonClass, cardClass } from '@renkei/ui';

const TOOL_USAGE_WINDOW_DAYS = 30;

/** The statuses of a run that is a task (not "Nothing to do"), for reading the latest tasks alone. */
const TASK_STATUSES = RUN_STATUSES.filter(isTask);

/** The dot before the status line: one colour for each thing it can say. */
const STATUS_DOT: Record<BotStatusTone, string> = {
  off: 'bg-gray-400',
  waiting: 'bg-amber-500',
  working: 'bg-blue-500',
  free: 'bg-green-500',
};

/** A heading inside the About card, with what sits at its row's end. */
function Fact({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactNode {
  return (
    <div className="border-t border-gray-200 py-3 dark:border-gray-800">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-gray-600 dark:text-gray-400">{title}</h3>
        {action}
      </div>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

const QUIET_LINK = 'text-xs font-medium text-blue-600 hover:underline dark:text-blue-400';

/**
 * One bot, as a teammate's page: its face, name and what it is doing now,
 * with Message as the one thing to press. Under that, its tabs: its
 * Tasks (what the page opens on), What it knows (instructions, knowledge,
 * memory), What it may do (its tools and limits), Usage (how many tasks
 * it has done and what they took) and, for its owner, Shared with. The About card beside them says the things that are true
 * whichever tab is in front: its job, what it watches, which bots it works
 * with, what it uses, and whether it is on the team at all.
 *
 * Everything is read and drawn here, on the server; which tab is in front
 * is the address's to say and bot-tabs.tsx's to show. What the page
 * decides (the tabs, the status line, what Tasks lists) is
 * bot-page.model.ts.
 */
export default async function AgentOverviewPage({
  params,
}: {
  params: Promise<{ agentId: string }>;
}): Promise<React.ReactNode> {
  const { agentId } = await params;

  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/agents/${agentId}`));
  }

  // Owner or grantee — a grantee sees the page exactly as the owner does
  // (that is what the grant is for); only the sharing controls and who it
  // works with stay the owner's own.
  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) {
    // A person who can ask it has no page of it to see; the way in is to message it.
    if (await resolveAgentUse(session.subject, agentId)) redirect(messageHref(agentId));
    notFound();
  }
  const agent = access.agent;
  const isOwner = access.viewerIsOwner;
  // The organization's own: whoever sees this page is an admin, and who
  // may ask it is a list of people and groups, not shares.
  const organization = isOrganizationBot(access.ownerSubject);
  const [audience, people] = organization
    ? await Promise.all([audienceOf(agentId), listIdentities()])
    : [null, []];

  const now = new Date();
  const [
    recentRuns,
    liveCounts,
    ownerBots,
    invocations,
    settingsResult,
    ownerDisplay,
    tokenUsage,
    tokensByModel,
    toolUsage,
    optimization,
  ] = await Promise.all([
    // Its latest work of every kind: the Tasks tab lists the tasks in it
    // and counts the rest in one line.
    listRunsForOwner(access.ownerSubject, agentId, { limit: RECENT_WINDOW }),
    listLiveRunCounts([agentId]),
    // The owner's bots, for the names of the ones it works with and, for
    // the owner, the ones that could be added.
    listAgents(access.ownerSubject),
    // Run tallies from the durable run log, which survives the retention
    // prune; calendar buckets, read against the org's per-day cap.
    getAgentInvocationCounts(agentId, now),
    getOrgSettings(),
    isOwner ? Promise.resolve(null) : getIdentityDisplay(access.ownerSubject),
    getAgentTokenUsage(agentId, now),
    getTokenUsageByModel(agentId, now),
    getAgentToolUsage(agentId, TOOL_USAGE_WINDOW_DAYS, now),
    // The optimizer's latest report — the owner's only; a grantee gets
    // null from the read itself and no panel below.
    isOwner ? latestOptimization(access.ownerSubject, agentId) : Promise.resolve(null),
  ]);
  // A bot on a busy inbox mostly finds nothing to do: when its latest work
  // holds too few tasks to fill the list, read the latest tasks alone.
  const latestTasks = needsOlderTasks(recentRuns)
    ? await listRunsForOwner(access.ownerSubject, agentId, {
        filter: { statuses: TASK_STATUSES },
        limit: TASK_ROWS + 1,
      })
    : null;
  const tasks = tasksView(recentRuns, latestTasks);

  const reviewNotes = parseReviewNotes(agent.reviewNotes);
  const status = botStatus(agent.enabled, liveCounts);
  const message = messageButton(agentId, agent.enabled);
  const uses = usesOf(agent.tools, CONNECTOR_CATALOG);
  // The owner picks from all their other bots; anyone else is only shown
  // the ones this bot already works with.
  const otherBots = ownerBots
    .filter((bot) => bot.id !== agentId && (isOwner || agent.teammates.includes(bot.id)))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const dailyCap = settingsResult.ok ? settingsResult.val.agentMaxRunsPerDay : null;
  const editHref = `/agents/${agentId}/edit`;
  const markdown = agentMarkdown({
    name: agent.name,
    description: agent.description,
    enabled: agent.enabled,
    instructions: agent.instructions,
    tools: agent.tools,
    triggers: agent.triggers,
    guardrails: agent.guardrails,
    canAskQuestions: agent.canAskQuestions,
    allowedActions: agent.allowedActions,
    limits: {
      minutes: settingsResult.ok ? settingsResult.val.agentRunTimeoutMinutes : 30,
      toolCalls: settingsResult.ok ? settingsResult.val.agentRunToolCallBudget : 150,
    },
  });
  const invocationRows: { label: string; count: number }[] = [
    { label: 'Today', count: invocations.agent.runs.today },
    { label: 'This week', count: invocations.agent.runs.week },
    { label: 'This month', count: invocations.agent.runs.month },
    { label: 'This quarter', count: invocations.agent.runs.quarter },
    { label: 'This year', count: invocations.agent.runs.year },
    { label: 'All time', count: invocations.agent.runs.allTime },
  ];

  const about = (
    <aside aria-labelledby="bot-about" className={`${cardClass()} pb-1`}>
      <h2 id="bot-about" className="mb-3 font-semibold">
        About
      </h2>

      <Fact
        title="Its job"
        action={
          <Link href={editHref} className={QUIET_LINK}>
            Edit
          </Link>
        }
      >
        {agent.description ? (
          <p className="break-words text-sm text-gray-800 dark:text-gray-200">
            {agent.description}
          </p>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No summary of its job yet. One is written when it is saved.
          </p>
        )}
      </Fact>

      <Fact
        title="Watches"
        action={
          <Link href={editHref} className={QUIET_LINK}>
            Add something to watch
          </Link>
        }
      >
        {agent.triggers.length > 0 ? (
          <ul className="space-y-1.5">
            {agent.triggers.map((trigger) => (
              <li key={trigger.id} className="break-words text-sm text-gray-800 dark:text-gray-200">
                {triggerSummary(trigger.draft)}
                {!trigger.enabled ? (
                  <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">(off)</span>
                ) : null}
                {trigger.lastError ? (
                  <p className="mt-0.5 break-words text-xs text-red-600 dark:text-red-400">
                    Last error: {trigger.lastError}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Nothing yet. It only works when asked.
          </p>
        )}
        <Link href={editHref} className={`${QUIET_LINK} mt-2 inline-block`}>
          Advanced: send it data from another system
        </Link>
      </Fact>

      <Fact title="Works with">
        <WorksWith agent={agent} others={otherBots} canEdit={isOwner} />
      </Fact>

      <Fact title="Uses">
        {uses.length > 0 ? (
          <ul aria-label="What it uses" className="flex flex-wrap gap-1.5">
            {uses.map((label) => (
              <li key={label} className={badgeClass()}>
                {label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">Nothing outside Renkei.</p>
        )}
      </Fact>

      <div className="flex items-center justify-between gap-3 border-t border-gray-200 py-3 dark:border-gray-800">
        <div>
          <h3 className="text-sm font-semibold">On the team</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Off means nobody can ask it and it starts nothing.
          </p>
        </div>
        {isOwner ? (
          <AgentEnabledToggle agent={agent} />
        ) : (
          <span className={badgeClass(agent.enabled ? 'green' : 'neutral')}>
            {agent.enabled ? 'On' : 'Off'}
          </span>
        )}
      </div>
    </aside>
  );

  const knows = (
    <>
      {reviewNotes.length > 0 ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
            Worth checking
          </p>
          <ul className="mt-1 list-disc space-y-2 pl-5 text-sm text-amber-900 dark:text-amber-200">
            {reviewNotes.map((note) => (
              <li key={note.issue} className="break-words">
                {note.issue}
                {note.fix ? (
                  <p className="mt-0.5 break-words text-xs text-amber-700/80 dark:text-amber-300/70">
                    Suggestion: {note.fix}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h2 className="mb-2 text-sm font-semibold">Its instructions</h2>
        {/* What every bot is given is not listed: it says nothing about this one. */}
        <InstructionsView instructions={agent.instructions} tools={withoutGiven(agent.tools)} />
      </div>

      <section aria-labelledby="bot-knowledge" className={cardClass()}>
        <h2 id="bot-knowledge" className="mb-3 text-sm font-semibold">
          Knowledge
        </h2>
        <KnowledgePanel agentId={agentId} />
      </section>

      <section aria-labelledby="bot-memory" className={cardClass()}>
        <h2 id="bot-memory" className="mb-3 text-sm font-semibold">
          What it remembers
        </h2>
        <MemoryPanel agentId={agentId} />
      </section>

      {isOwner ? (
        /* Anchored so the usage page's "Improve" links land here
           (bot-page.model.ts tabForHash brings this tab to the front). Open
           by default when a report exists or a pass is running — the owner
           followed a link to see it, not to find it. */
        <div id="improve" className="scroll-mt-16">
          <CollapsibleSection title="Improve" defaultOpen={optimization !== null}>
            <ImprovePanel agentId={agentId} initial={optimization} />
          </CollapsibleSection>
        </div>
      ) : null}
    </>
  );

  const may = (
    <>
      <PermissionsTab agent={agent} canEdit={isOwner} />

      <section aria-labelledby="bot-limits" className={cardClass()}>
        <h2 id="bot-limits" className="mb-2 text-sm font-semibold">
          Its limits
        </h2>
        <ul className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
          <li>It may pause to ask you a question; its clock stops while it waits.</li>
          {settingsResult.ok ? (
            <li>
              Each task: up to {settingsResult.val.agentRunToolCallBudget} tool calls and{' '}
              {settingsResult.val.agentRunTimeoutMinutes} minutes of active time.
            </li>
          ) : null}
        </ul>
        {agent.guardrails ? (
          <>
            <h3 className="mb-1 mt-3 text-xs font-semibold text-gray-600 dark:text-gray-400">
              Guardrails
            </h3>
            <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 dark:bg-gray-900 dark:text-gray-200">
              {agent.guardrails}
            </pre>
          </>
        ) : null}
      </section>
    </>
  );

  // How much it has worked and what that took. The tasks themselves are
  // on the Tasks tab and, all of them, on its history page.
  const usage = (
    <>
      <section aria-labelledby="bot-task-counts" className={cardClass()}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="bot-task-counts" className="text-sm font-semibold">
            Tasks it has done
          </h2>
          <Link href={`/agents/${agentId}/runs`} className={QUIET_LINK}>
            See every task
          </Link>
        </div>
        <dl className="grid grid-cols-3 gap-2">
          {invocationRows.map((row) => (
            <div
              key={row.label}
              className="rounded-md bg-gray-50 px-2 py-1.5 text-center dark:bg-gray-900"
            >
              <dd className="text-base font-semibold tabular-nums">
                {row.count.toLocaleString('en-US')}
              </dd>
              <dt className="text-[11px] text-gray-500 dark:text-gray-400">{row.label}</dt>
            </div>
          ))}
        </dl>
        {dailyCap !== null ? (
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            All bots together today: {invocations.orgToday.toLocaleString('en-US')} of the{' '}
            {dailyCap.toLocaleString('en-US')}-per-day cap.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="bot-usage" className={cardClass()}>
        <h2 id="bot-usage" className="mb-3 text-sm font-semibold">
          What that took
        </h2>
        <AgentUsagePanel
          tokens={tokenUsage}
          byModel={tokensByModel}
          tools={toolUsage}
          toolWindowDays={TOOL_USAGE_WINDOW_DAYS}
        />
      </section>
    </>
  );

  return (
    <div className="mx-auto max-w-5xl">
      {/* The header says who this is and what it is doing, then the one
          thing to press. It wraps: on a phone the buttons take a line of
          their own under the name. */}
      <header className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <BackLink href={`/agents`} label="All bots" />
          <BotFace id={agent.id} name={agent.name} size="lg" />
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold">{agent.name}</h1>
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-gray-600 dark:text-gray-400">
              <span
                aria-hidden="true"
                className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[status.tone]}`}
              />
              <span data-testid="bot-status">{status.line}</span>
              {organization ? <span>· the organization’s bot</span> : null}
              {isOwner ? null : (
                <span>
                  · shared by {ownerDisplay?.displayName || ownerDisplay?.email || 'a colleague'}
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-start gap-2 text-sm">
            {message.href ? (
              <Link
                href={message.href}
                title={`Start a chat with ${agent.name}: it takes the task and answers there`}
                className={`${buttonClass()} inline-flex items-center gap-1.5`}
              >
                <Icon path={ICONS.chat} />
                Message
              </Link>
            ) : (
              <button
                type="button"
                disabled
                aria-describedby="bot-message-off"
                className={`${buttonClass()} inline-flex items-center gap-1.5`}
              >
                <Icon path={ICONS.chat} />
                Message
              </button>
            )}
            <CoachTarget name="agent-edit" as="span" className="inline-flex">
              <Link
                href={editHref}
                className={`${buttonClass('quiet')} inline-flex items-center gap-1.5`}
              >
                <Icon path={ICONS.pencil} />
                Edit
              </Link>
            </CoachTarget>
            <BotActions
              agentId={agentId}
              agentName={agent.name}
              markdown={markdown}
              canStart={canStartByHand(agent.triggers.map((trigger) => trigger.draft.kind))}
              canShare={isOwner}
            />
          </div>
          {message.reason ? (
            <p id="bot-message-off" className="text-xs text-gray-500 dark:text-gray-400">
              {message.reason}
            </p>
          ) : null}
        </div>
      </header>

      <BotTabs
        viewerIsOwner={isOwner}
        about={about}
        panels={{
          tasks: <TasksList agentId={agentId} view={tasks} />,
          knows,
          may,
          usage,
          shared: !isOwner ? null : organization ? (
            <OpenToTab
              agentId={agentId}
              audience={audience ?? { subjects: [], groups: [] }}
              people={people}
            />
          ) : (
            <SharedWithTab agentId={agentId} />
          ),
        }}
      />
    </div>
  );
}
