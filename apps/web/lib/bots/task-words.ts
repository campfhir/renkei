/**
 * The words a person reads about a bot's work. Inside, a bot has runs
 * started by triggers; to the person it has tasks, and things it watches.
 * A task has no title of its own — what it was asked and what it answered
 * are sealed with its owner's key — so a task is named by how it reached
 * the bot, and the page adds when.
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
