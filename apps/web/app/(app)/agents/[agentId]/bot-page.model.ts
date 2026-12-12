/**
 * One bot's page (page.tsx): which tabs it has and which one the address
 * asks for, the line under the bot's name, whether Message can be pressed,
 * and what the Tasks tab lists and the quiet line over it.
 *
 * Tasks is what the page opens on, so it is the tab the address does not
 * name. The tabs follow the project page's (project-page.model.ts): the
 * address says which is in front, and the arrow keys walk them. Tested in
 * bot-page.model.test.ts.
 */

import { isTask, lookedAtLine, taskCount } from '@/lib/bots/task-words';

export type BotTab = 'tasks' | 'watches' | 'knows' | 'may' | 'usage' | 'team';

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
  team: 'Team',
};

/**
 * A bot has its tasks, what it watches, what it knows, what it may do, how
 * much it has been used, and its team: the people it is shared with and
 * the bots it works with. Everyone who can see the bot has every tab; what
 * only its owner may change is left out of the tab's content, not the row.
 */
export function botTabs(): BotTabItem[] {
  const ids: BotTab[] = ['tasks', 'watches', 'knows', 'may', 'usage', 'team'];
  return ids.map((id) => ({ id, label: LABELS[id] }));
}

/** What a tab was called in an address written before it was renamed. */
const OLD_TAB_NAMES: Record<string, BotTab> = { shared: 'team' };

/**
 * The tab `?tab=` asks for; Tasks when it names none or one there is not.
 * An old link to "Shared with" (`?tab=shared`) opens Team, where sharing is.
 */
export function tabFromParam(param: string | null, tabs: BotTabItem[]): BotTab {
  const asked = param === null ? null : (OLD_TAB_NAMES[param] ?? param);
  return tabs.find((tab) => tab.id === asked)?.id ?? 'tasks';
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
