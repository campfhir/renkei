/**
 * The words a person reads about a bot's work. Inside, a bot has runs
 * started by triggers; to the person it has tasks, and things it watches.
 * A task has a name, a few plain words stored in the clear ("Reply to
 * Acme about the invoice"): what it was asked in a chat, an email's
 * subject, a meeting's topic, or what the bot called it when it finished.
 * What it was asked in full and what it answered stay sealed with its
 * owner's key. A task nothing has named (every task from before names,
 * and one started by hand or by a schedule until the bot finishes it) is
 * named by how it reached the bot, and the page adds when.
 *
 * Pure; shared by the bots list, a bot's page and the chat.
 */

/** How a task reached the bot, by the run's trigger kind. */
export function taskSource(triggerKind: string): string {
  switch (triggerKind) {
    case 'chat':
      return 'Asked in a chat';
    case 'event':
      return 'From something it watches';
    case 'schedule':
      return 'On its schedule';
    case 'agent':
      return 'Handed over by another bot';
    case 'api':
      return 'Sent by another system';
    case 'manual':
      return 'Started by hand';
    default:
      return 'Started';
  }
}

/** What a screen calls a task, and the smaller line under that. */
export interface TaskName {
  /** The task's own name, or how it reached the bot when it has none. */
  name: string;
  /** How it reached the bot, when the name above is its own; else null. */
  source: string | null;
}

/**
 * The one rule for naming a task on a screen: its title when it has one,
 * with how it reached the bot as the small second line; without a title,
 * how it reached the bot is the name and there is no second line. A title
 * of only white space counts as none.
 */
export function taskName(title: string | null | undefined, triggerKind: string): TaskName {
  const own = title?.trim();
  const source = taskSource(triggerKind);
  return own ? { name: own, source } : { name: source, source: null };
}

/**
 * Whether a run is a task a person wants listed. A bot that looked at what
 * came in and found nothing to do (status `stopped`) did no task: those
 * are counted in one quiet line, not listed.
 */
export function isTask(status: string): boolean {
  return status !== 'stopped';
}

/** "3 tasks", "1 task", "no tasks". */
export function taskCount(count: number): string {
  return count === 0 ? 'no tasks' : `${count} ${count === 1 ? 'task' : 'tasks'}`;
}

/**
 * The quiet line over a task list: how much the bot looked at against how
 * much of it became a task, or null when it never looked at something and
 * left it.
 */
export function lookedAtLine(lookedAt: number, tasks: number): string | null {
  if (lookedAt <= tasks) return null;
  const nothing = lookedAt - tasks;
  return `It looked at ${lookedAt} ${lookedAt === 1 ? 'thing' : 'things'} and found ${
    tasks === 0 ? 'nothing to do' : `${taskCount(tasks)} in them`
  }; ${nothing} needed nothing.`;
}
