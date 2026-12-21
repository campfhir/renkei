import CoachTarget from '@/components/coach-marks/anchor';
import FaceButton from '@/components/face-button';
import BackLink from '@/components/back-link';
import React from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveAgentAccess, resolveAgentUse } from '@/lib/agents/access-grants';
import { messageHref } from '../agents-list.model';
import { getIdentityDisplay, listIdentities } from '@/lib/identity';
import { isOrganizationBot } from '@renkei/agents';
import { audienceOf } from '@/lib/agents/organization-bots';
import {
  RUN_STATUSES,
  listLastTurnsForOwner,
  listLiveRunCounts,
  listRunsForOwner,
} from '@/lib/agents/runs-view';
import { listPendingAsks } from '@/lib/agents/pending-ask';
import { listAgents } from '@/lib/agents/store';
import { parseReviewNotes } from '@/lib/agents/notes';
import { agentMarkdown } from '@/lib/agents/export-markdown';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { isTask } from '@/lib/bots/task-words';
import { Icon, ICONS } from '@/components/icons';
import CollapsibleSection from '@/components/collapsible-section';
import AgentEnabledToggle from '@/components/agent-enabled-toggle';
import BotFace from '@/components/bot-face';
import { listChatModels } from '@/lib/chat/models';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import MemoryPanel from './memory-panel';
import KnowledgePanel from './knowledge-panel';
import InstructionsEditor from './instructions-editor';
import WhatItDoes from './what-it-does';
import SetupCard from './setup-card';
import { setupSteps } from './setup.model';
import { offeredToBot, suggestedToConnect } from './permissions.model';
import GuardrailsEditor from './guardrails-editor';
import BotName from './bot-name';
import BotUsage from './bot-usage';
import { getBotUsageReport } from './bot-usage-actions';
import ThinksWith from './thinks-with';
import WatchesTab from './watches-tab';
import { init as initWatches, systemCard, watchCards, watchingSummary } from './watches.model';
import { DEFAULT_PERIOD_KEY } from '../../utilization/window';
import ImprovePanel from './improve-panel';
import BotActions from './bot-actions';
import BotTabs from './bot-tabs';
import TasksList from './tasks-list';
import WhatHoldsIt from './runs/what-holds-it';
import { taskRows } from './tasks-list.model';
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
  type BotStatusTone,
} from './bot-page.model';
import { latestOptimization } from '@/lib/agents/optimization-store';
import { withoutGiven } from '@/lib/agents/platform-tools';
import { couldConnect } from '@/lib/connectors/could-connect';
import { listAvailableTools } from '@/lib/mcp-tools/tool-catalog';
import { badgeClass, buttonClass, cardClass } from '@renkei/ui';

/** The statuses of a run that is a task (not "Nothing to do"), for reading the latest tasks alone. */
const TASK_STATUSES = RUN_STATUSES.filter(isTask);

/** The dot before the status line: one colour for each thing it can say. */
const STATUS_DOT: Record<BotStatusTone, string> = {
  off: 'bg-gray-400',
  waiting: 'bg-amber-500',
  working: 'bg-blue-500',
  free: 'bg-green-500',
};

/**
 * One bot, as a teammate's page: its face, name and what it is doing now,
 * with Message as the one thing to press, and its job in a sentence or
 * two. Under that, its tabs: its Tasks (what the page opens on), Watches
 * (what starts it unasked), What it knows (instructions, the model it
 * thinks with, knowledge, memory), What it may do (its tools and limits),
 * Usage (what it took, and who used it) and Team (who it is shared with,
 * the bots it works with, and whether it is on the team at all).
 *
 * There is no separate screen to edit a bot. Its owner changes each part
 * where it is shown: the name beside the pencil, the job under its
 * name (which has its instructions written again), the watches on their
 * tab, the instructions on What it knows, the tools on What it may do.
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

  const [
    recentRuns,
    liveCounts,
    ownerBots,
    settingsResult,
    ownerDisplay,
    usageReport,
    models,
    optimization,
  ] = await Promise.all([
    // Its latest work of every kind: the Tasks tab lists the tasks in it
    // and counts the rest in one line.
    listRunsForOwner(access.ownerSubject, agentId, { limit: RECENT_WINDOW }),
    listLiveRunCounts([agentId]),
    // The owner's bots, for the names of the ones it works with and, for
    // the owner, the ones that could be added.
    listAgents(access.ownerSubject),
    getOrgSettings(),
    isOwner ? Promise.resolve(null) : getIdentityDisplay(access.ownerSubject),
    // The Usage tab's first period, in the zone the viewer's proxy
    // forwards when one does; a period pressed there asks again in the
    // browser's own.
    getBotUsageReport(
      agentId,
      DEFAULT_PERIOD_KEY,
      (await headers()).get('x-vercel-ip-timezone') ?? undefined
    ),
    // A bot thinks with a chat model; an image generation model cannot answer.
    listChatModels().catch((error: unknown) => {
      logger.error(
        '{actor} opened the page of bot "{agent}", but the chat models could not be listed; the model it thinks with cannot be changed there: {error}',
        {
          component: 'web/agents',
          ...who(session),
          agentId,
          agent: access.agent.name,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return [];
    }),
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
  // Each row says what came of its task, and a waiting one what it asks:
  // the answers are sealed with the owner's key, so they are opened here.
  const [lastTurns, pendingAsks] = await Promise.all([
    listLastTurnsForOwner(
      access.ownerSubject,
      tasks.rows.map((run) => run.id)
    ),
    listPendingAsks(agentId, access.ownerSubject, isOwner),
  ]);
  const rows = taskRows(tasks.rows, lastTurns, pendingAsks);

  const reviewNotes = parseReviewNotes(agent.reviewNotes);
  const status = botStatus(agent.enabled, liveCounts);
  const message = messageButton(agentId, agent.enabled);
  // What is left to set up, for its owner, until it has worked once. An
  // organization's bot is given the organization's accounts by an admin,
  // so nothing of a person's is offered to connect for it.
  const settingUp = isOwner && recentRuns.length === 0;
  const [givable, offers] =
    settingUp && !organization
      ? await Promise.all([
          listAvailableTools(access.ownerSubject).then(offeredToBot),
          couldConnect(access.ownerSubject),
        ])
      : [null, []];
  const setup = setupSteps({
    agentId,
    // Renkei's own tools, which every bot is given, reach nothing of a person's.
    tools: withoutGiven(agent.tools),
    canGive: givable === null || givable.length > 0,
    toConnect: suggestedToConnect(agent, offers),
    hasWorked: !settingUp,
    messageHref: message.href,
  });
  // The owner picks from all their other bots; anyone else is only shown
  // the ones this bot already works with.
  const otherBots = ownerBots
    .filter((bot) => bot.id !== agentId && (isOwner || agent.teammates.includes(bot.id)))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  // Every other bot of the owner's, for a watch that follows one.
  const followable = ownerBots
    .filter((bot) => bot.id !== agentId)
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const watches = initWatches(agent.triggers);
  const watchContext = {
    connectors: [],
    others: followable,
    organization,
    catalog: CONNECTOR_CATALOG,
  };
  // Each watch that is on, in a few words: what the drafting
  // request is told when the job is changed.
  const watchLines = watchingSummary([
    ...watchCards(watches, watchContext),
    systemCard(watches, watchContext),
  ]);
  const modelChoices = [...models]
    .sort((left, right) => left.label.localeCompare(right.label))
    .map((model) => ({ id: model.id, label: model.label, isDefault: model.isDefault }));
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
  const team = (
    <>
      {!isOwner ? null : organization ? (
        <OpenToTab
          agentId={agentId}
          audience={audience ?? { subjects: [], groups: [] }}
          people={people}
        />
      ) : (
        <SharedWithTab agentId={agentId} />
      )}

      <section aria-labelledby="bot-works-with" className={cardClass()}>
        <h2 id="bot-works-with" className="mb-2 text-sm font-semibold">
          Bots it works with
        </h2>
        <WorksWith agent={agent} others={otherBots} canEdit={isOwner} />
      </section>

      <section
        aria-labelledby="bot-on-team"
        className={`${cardClass()} flex items-center justify-between gap-3`}
      >
        <div>
          <h2 id="bot-on-team" className="text-sm font-semibold">
            On the team
          </h2>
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
      </section>
    </>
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

      <InstructionsEditor agent={agent} watchLines={watchLines} canEdit={isOwner} />

      <section aria-labelledby="bot-thinks-with" className={cardClass()}>
        <h2 id="bot-thinks-with" className="mb-2 text-sm font-semibold">
          Thinks with
        </h2>
        <ThinksWith agent={agent} models={modelChoices} canEdit={isOwner} />
      </section>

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
            <ImprovePanel agent={agent} initial={optimization} />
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
        <GuardrailsEditor agent={agent} canEdit={isOwner} />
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
          {isOwner ? (
            <FaceButton
              kind="agent"
              id={agent.id}
              label="Change its photo"
              title={`A photo for ${agent.name}`}
              endpoint={`/api/agents/${agent.id}/photo`}
              placeholder={<BotFace id={agent.id} name={agent.name} size="lg" />}
            >
              <BotFace id={agent.id} name={agent.name} size="lg" />
            </FaceButton>
          ) : (
            <BotFace id={agent.id} name={agent.name} size="lg" />
          )}
          <div className="min-w-0">
            <BotName agent={agent} canEdit={isOwner} />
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
          <div className="flex flex-wrap items-start gap-2 text-sm sm:justify-end">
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
            <BotActions
              agentId={agentId}
              agentName={agent.name}
              markdown={markdown}
              canStart={canStartByHand(agent.triggers.map((trigger) => trigger.draft.kind))}
              canShare={isOwner}
              canDelete={isOwner}
            />
          </div>
          {message.reason ? (
            <p id="bot-message-off" className="text-xs text-gray-500 dark:text-gray-400">
              {message.reason}
            </p>
          ) : null}
        </div>
      </header>

      <CoachTarget name="agent-edit">
        <WhatItDoes agent={agent} watchLines={watchLines} canEdit={isOwner} />
      </CoachTarget>

      <SetupCard steps={setup} />

      <BotTabs
        panels={{
          tasks: (
            <>
              <WhatHoldsIt agentId={agentId} />
              <TasksList agentId={agentId} rows={rows} line={tasks.line} older={tasks.more} />
            </>
          ),
          watches: (
            <WatchesTab
              agent={agent}
              ownerSubject={access.ownerSubject}
              others={followable}
              organization={organization}
              canEdit={isOwner}
            />
          ),
          knows,
          may,
          usage: <BotUsage agentId={agentId} initial={usageReport} />,
          team,
        }}
      />
    </div>
  );
}
