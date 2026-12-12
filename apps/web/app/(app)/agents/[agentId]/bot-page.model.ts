/**
 * One bot's page (page.tsx): which tabs it has and which one the address
 * asks for, the line under the bot's name, whether Message can be pressed,
 * what the Tasks tab lists and the quiet line over it, and which
 * connectors the About card names under "Uses".
 *
 * Tasks is what the page opens on, so it is the tab the address does not
 * name. The tabs follow the project page's (project-page.model.ts): the
 * address says which is in front, and the arrow keys walk them. Tested in
 * bot-page.model.test.ts.
 */

import { isTask, lookedAtLine, taskCount } from '@/lib/bots/task-words';

export type BotTab = 'tasks' | 'watches' | 'knows' | 'may' | 'usage' | 'shared';

export interface BotTabItem {
  id: BotTab;
  label: string;
}

const LABELS: Record<BotTab, string> = {
  tasks: 'Tasks',
  watches: 'Watches',
  knows: 'What it knows',
  may: 'What it may do',
  usage: 'Usage',
  shared: 'Shared with',
};

/**
 * A bot has its tasks, what it watches, what it knows, what it may do and
 * how much it has been used. Who it is shared with is its owner's to see
 * and change, so a colleague the bot was shared with has no such tab.
 */
export function botTabs(viewerIsOwner: boolean): BotTabItem[] {
  const ids: BotTab[] = viewerIsOwner
    ? ['tasks', 'watches', 'knows', 'may', 'usage', 'shared']
    : ['tasks', 'watches', 'knows', 'may', 'usage'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

/**
 * Whether the About card sits beside a tab. Usage is figures and tables
 * about the period chosen, and takes the whole width for them.
 */
export function showsAbout(tab: BotTab): boolean {
  return tab !== 'usage';
}

/** The tab `?tab=` asks for; Tasks when it names none, or one this viewer lacks. */
export function tabFromParam(param: string | null, tabs: BotTabItem[]): BotTab {
  return tabs.find((tab) => tab.id === param)?.id ?? 'tasks';
}

/**
 * The address's query once a tab is pressed, everything else in it kept:
 * `?tab=knows`, and for Tasks no `tab` at all ('' when nothing is left).
 */
export function tabQuery(tab: BotTab, search: string): string {
  const params = new URLSearchParams(search);
  if (tab === 'tasks') params.delete('tab');
  else params.set('tab', tab);
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * Where a key moves from the current tab: the arrows step and wrap, Home
 * and End go to the ends; any other key goes nowhere (null).
 */
export function tabForKey(key: string, current: BotTab, tabs: BotTabItem[]): BotTab | null {
  const index = tabs.findIndex((tab) => tab.id === current);
  if (index < 0) return null;
  const last = tabs.length - 1;
  const to =
    key === 'ArrowRight'
      ? index === last
        ? 0
        : index + 1
      : key === 'ArrowLeft'
        ? index === 0
          ? last
          : index - 1
        : key === 'Home'
          ? 0
          : key === 'End'
            ? last
            : null;
  return to === null ? null : tabs[to]!.id;
}

/** The places on this page a link names with `#…`, and the tab each is on. */
const HASH_TABS: Record<string, BotTab> = { improve: 'knows' };

/**
 * The tab a link's `#…` is on, for a link written before the page had
 * tabs (the usage page's "Improve" goes to `#improve`). Null when the
 * address names no such place, or one on a tab this viewer lacks.
 */
export function tabForHash(hash: string, tabs: BotTabItem[]): BotTab | null {
  const named = HASH_TABS[hash.replace(/^#/, '')];
  return named && tabs.some((tab) => tab.id === named) ? named : null;
}

/** What the dot beside the status line says: one colour each. */
export type BotStatusTone = 'off' | 'waiting' | 'working' | 'free';

export interface BotStatus {
  tone: BotStatusTone;
  line: string;
}

/**
 * The line under the bot's name. Off says so and nothing else: a bot that
 * is off starts nothing, whatever is left in its queue. A task waiting for
 * the person comes before the work in hand, since it is the one thing here
 * that needs them. Work in hand is what it is doing and what is up next.
 */
export function botStatus(
  enabled: boolean,
  live: readonly { status: 'queued' | 'running' | 'waiting'; count: number }[]
): BotStatus {
  if (!enabled) return { tone: 'off', line: 'Off' };
  const count = (status: string) =>
    live.filter((row) => row.status === status).reduce((sum, row) => sum + row.count, 0);
  if (count('waiting') > 0) return { tone: 'waiting', line: 'Waiting for you' };
  const working = count('running') + count('queued');
  if (working > 0) return { tone: 'working', line: `Working on ${taskCount(working)}` };
  return { tone: 'free', line: 'Free' };
}

/**
 * Message opens a chat with the bot. A bot that is off answers nobody, so
 * the button is shown but cannot be pressed, and says why.
 */
export function messageButton(
  agentId: string,
  enabled: boolean
): { href: string; reason: null } | { href: null; reason: string } {
  return enabled
    ? { href: `/chat/new?agent=${encodeURIComponent(agentId)}`, reason: null }
    : { href: null, reason: 'It is off. Turn it on to message it.' };
}

/**
 * Whether "Start a task now" is offered. A bot that only ever starts from
 * something it watches expects what arrived, and started by hand it has
 * none of it: a confusing failure rather than a try-out, so the menu
 * leaves it out there.
 */
export function canStartByHand(watchKinds: readonly string[]): boolean {
  return watchKinds.length === 0 || watchKinds.some((kind) => kind !== 'event');
}

/** How many of the bot's latest pieces of work the page reads to fill the Tasks tab. */
export const RECENT_WINDOW = 50;
/** How many tasks the tab lists before it sends the person to the full history. */
export const TASK_ROWS = 10;

/**
 * Whether the latest work alone leaves the list short. A bot that watches
 * a busy inbox mostly finds nothing to do, and a window full of that holds
 * few tasks: the page then asks for the latest tasks by themselves.
 */
export function needsOlderTasks(recent: readonly { status: string }[]): boolean {
  return (
    recent.length >= RECENT_WINDOW && recent.filter((run) => isTask(run.status)).length < TASK_ROWS
  );
}

export interface TasksView<Run> {
  /** The tasks listed, newest first. */
  rows: Run[];
  /** How much it looked at against how much became a task, when some of it needed nothing. */
  line: string | null;
  /** Whether there may be more tasks than the rows show. */
  more: boolean;
}

/**
 * What the Tasks tab shows. `recent` is the bot's latest work of every
 * kind, newest first; what needed nothing is left out of the rows and
 * counted in the quiet line instead. `latestTasks` is the latest tasks
 * alone, read when `needsOlderTasks` said the window was short of them.
 */
export function tasksView<Run extends { status: string }>(
  recent: readonly Run[],
  latestTasks: readonly Run[] | null = null
): TasksView<Run> {
  const inWindow = recent.filter((run) => isTask(run.status));
  const tasks = latestTasks ?? inWindow;
  return {
    rows: tasks.slice(0, TASK_ROWS),
    line: lookedAtLine(recent.length, inWindow.length),
    more: tasks.length > TASK_ROWS || recent.length >= RECENT_WINDOW,
  };
}

/** What the Tasks tab says when the bot has done no task yet. */
export const NO_TASKS = 'No tasks yet. Message it, or give it something to watch.';

/** A connector as the catalog lists it (lib/connector-catalog.ts), as far as this page reads it. */
export interface UsesCatalogEntry {
  label: string;
  /** `jira_*`, or several patterns with commas between; a name with no star is one tool. */
  toolPrefix: string;
  /** False for Renkei's own surfaces, which a bot does not sign in to. */
  userConnectable: boolean;
}

/** How much of a tool's name a catalog pattern claims; 0 when it does not match. */
function claimed(tool: string, pattern: string): number {
  if (pattern.endsWith('*')) {
    const prefix = pattern.slice(0, -1);
    return prefix.length > 0 && tool.startsWith(prefix) ? prefix.length : 0;
  }
  return tool === pattern ? pattern.length : 0;
}

/**
 * The connectors a bot's tools come from, each once, in the catalog's
 * order. A tool belongs to the connector whose prefix claims most of its
 * name (`jira_admin_*` before `jira_*`). Renkei's own surfaces are left
 * out: "Uses" names what the bot reaches outside. A tool of a server
 * someone added (`server__tool`) is named by its server, after the rest.
 */
export function usesOf(tools: readonly string[], catalog: readonly UsesCatalogEntry[]): string[] {
  const matched = new Set<number>();
  const servers: string[] = [];
  for (const tool of tools) {
    let best = -1;
    let bestLength = 0;
    catalog.forEach((entry, index) => {
      for (const pattern of entry.toolPrefix.split(',')) {
        const length = claimed(tool, pattern.trim());
        if (length > bestLength) {
          best = index;
          bestLength = length;
        }
      }
    });
    if (best >= 0) {
      matched.add(best);
      continue;
    }
    const split = tool.indexOf('__');
    if (split > 0 && !servers.includes(tool.slice(0, split))) servers.push(tool.slice(0, split));
  }
  return [
    ...catalog.filter((entry, index) => matched.has(index) && entry.userConnectable),
    ...servers.map((label) => ({ label })),
  ].map((entry) => entry.label);
}
