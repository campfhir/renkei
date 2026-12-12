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
import { RUN_STATUSES, listLiveRunCounts, listRunsForOwner } from '@/lib/agents/runs-view';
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
import JobEditor from './job-editor';
import GuardrailsEditor from './guardrails-editor';
import BotName from './bot-name';
import BotUsage from './bot-usage';
import { getBotUsageReport } from './bot-usage-actions';
import ThinksWith from './thinks-with';
import WatchesTab from './watches-tab';
import { init as initWatches, systemCard, watchCards, watchingSummary } from './watches.model';
import { DEFAULT_PERIOD_KEY } from '../../utilization/window';
import { friendlyToolName } from '@/lib/tool-name';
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
 * Tasks (what the page opens on), Watches (what starts it unasked), What
 * it knows (instructions, knowledge, memory), What it may do (its tools
 * and limits), Usage (what it took, and who used it) and, for its owner,
 * Shared with. The About card beside them says the things that are true
 * whichever tab is in front: its job, what it watches, which bots it works
 * with, what it uses, the model it thinks with, and whether it is on the
 * team at all.
 *
 * There is no separate screen to edit a bot. Its owner changes each part
 * where it is shown: the name beside the pencil, the job in the About
 * card (which has its instructions written again), the watches on their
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

  const reviewNotes = parseReviewNotes(agent.reviewNotes);
  const status = botStatus(agent.enabled, liveCounts);
  const message = messageButton(agentId, agent.enabled);
  const uses = usesOf(agent.tools, CONNECTOR_CATALOG);
  // The owner picks from all their other bots; anyone else is only shown
  // the ones this bot already works with.
  const otherBots = ownerBots
    .filter((bot) => bot.id !== agentId && (isOwner || agent.teammates.includes(bot.id)))
    .map((bot) => ({ id: bot.id, name: bot.name }));
  // Every other bot of the owner's, for a watch that follows one.
  const followable = ownerBots
    .filter((bot) => bot.id !== agentId)
    .map((bot) => ({ id: bot.id, name: bot.name }));
  const watchesHref = `/agents/${agentId}?tab=watches`;
  const watches = initWatches(agent.triggers);
  const watchContext = {
    connectors: [],
    others: followable,
    organization,
    catalog: CONNECTOR_CATALOG,
  };
  // Each watch that is on, in a few words: the About card's list, and
  // what the drafting request is told when the job is changed.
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
  const about = (
    <aside aria-labelledby="bot-about" className={`${cardClass()} pb-1`}>
      <h2 id="bot-about" className="mb-3 font-semibold">
        About
      </h2>

      <JobEditor agent={agent} watchLines={watchLines} canEdit={isOwner} />

      <Fact
        title="Watches"
        action={
          <Link href={watchesHref} className={QUIET_LINK}>
            {isOwner ? 'Change' : 'See'}
          </Link>
        }
      >
        {watchLines.length > 0 ? (
          <ul aria-label="What it watches" className="space-y-1.5">
            {watchLines.map((line) => (
              <li key={line} className="break-words text-sm text-gray-800 dark:text-gray-200">
                {line}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Nothing yet. It only works when asked.
          </p>
        )}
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
        <Link href={`/agents/${agentId}?tab=may`} className={`${QUIET_LINK} mt-2 inline-block`}>
          {isOwner ? 'Change what it may do' : 'See what it may do'}
        </Link>
      </Fact>

      <Fact title="Thinks with">
        <ThinksWith agent={agent} models={modelChoices} canEdit={isOwner} />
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

      <InstructionsEditor agent={agent} watchLines={watchLines} canEdit={isOwner} />

      <section aria-label="Tools">
        <h2 className="mb-2 text-sm font-semibold">Tools</h2>
        {/* What every bot is given is not listed: it says nothing about this one. */}
        {withoutGiven(agent.tools).length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No tools. It can only think over what it is given.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {withoutGiven(agent.tools).map((tool) => (
              <li key={tool} title={tool} className={badgeClass()}>
                {friendlyToolName(tool, null)}
              </li>
            ))}
          </ul>
        )}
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
          <BotFace id={agent.id} name={agent.name} size="lg" />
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
        about={<CoachTarget name="agent-edit">{about}</CoachTarget>}
        panels={{
          tasks: <TasksList agentId={agentId} view={tasks} />,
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
