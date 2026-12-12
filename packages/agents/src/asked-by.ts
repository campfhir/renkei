/**
 * What a bot may change when somebody other than its owner hands it a task.
 *
 * A bot works as its owner, on its owner's accounts, whoever asked. So
 * when the owner shares it, they say per person what that person's asking
 * may lead to (the share's "changes"):
 *
 *   - 'deny': the bot only looks things up for them. It is offered nothing
 *     that changes anything, has no teammate to pass the task to, and is
 *     told to say so when asked for a change.
 *   - 'ask': it may prepare a change, and every one waits for the owner,
 *     whatever the bot runs without asking for the owner themselves.
 *   - 'allow': the bot's own permissions apply, as if the owner had asked.
 *
 * That choice belongs to a person who "can ask it". A person who "can
 * manage it" sees and edits the bot as its owner does, and what they start
 * is treated as it always was: as a task from outside, which the
 * organization's policy lets wait (act-approval.ts). So is a task from a
 * person whose share has since lapsed or been taken away.
 *
 * Beneath every standing the organization's rules hold: a locked tool
 * always waits, and a policy of 'all' makes everything wait.
 *
 * Pure: the engine reads the share and asks here.
 */

/** The kinds of share (agent_access_grants.access). */
export type ShareAccess = 'ask' | 'manage';
/** What a person who can ask may set off (agent_access_grants.changes). */
export type ShareChanges = 'deny' | 'ask' | 'allow';

/** The asker, as the bot's permissions see them. */
export type AskerStanding =
  /** The owner, or nobody in particular (a schedule, an event): the bot's own rules. */
  | 'owner'
  /** A person who can manage it, or one with no share left: a task from outside. */
  | 'outside'
  | 'deny'
  | 'ask'
  | 'allow';

/**
 * The person a task is for, when that is somebody other than the bot's
 * owner: they started it by hand or from a chat. Null for the owner's own
 * tasks and for a schedule, an event or another bot.
 */
export function otherAsker(run: {
  triggerKind: string;
  triggeredBySubject: string | null;
  ownerSubject: string;
}): string | null {
  const byPerson = run.triggerKind === 'manual' || run.triggerKind === 'chat';
  if (!byPerson || run.triggeredBySubject === null) return null;
  return run.triggeredBySubject === run.ownerSubject ? null : run.triggeredBySubject;
}

export function askerStanding(input: {
  /** A person other than the owner started this task by hand or from a chat. */
  startedByOther: boolean;
  /** That person's unexpired share of the bot, if they hold one. */
  share: { access: ShareAccess; changes: ShareChanges } | null;
}): AskerStanding {
  if (!input.startedByOther) return 'owner';
  if (!input.share || input.share.access === 'manage') return 'outside';
  return input.share.changes;
}

/** Whether the bot is offered anything that changes something, or a teammate to hand the task to. */
export function askerMayChange(standing: AskerStanding): boolean {
  return standing !== 'deny';
}

/** Whether every change waits for the owner, whatever the bot is allowed. */
export function ownerDecidesFor(standing: AskerStanding): boolean {
  return standing === 'ask';
}

/**
 * Whether the task counts as started from outside for the organization's
 * policy; null leaves it to how the run was started (a schedule, an event).
 */
export function outsideFor(standing: AskerStanding): boolean | null {
  if (standing === 'owner') return null;
  return standing !== 'allow';
}

/** What the bot is told when it may only look things up for the person who asked. */
export function readOnlyAskerText(asker: string, owner: string): string {
  return (
    `This task was asked by ${asker}, not by ${owner}, whose bot you are. ` +
    `${owner} lets ${asker} ask you things but not have you change anything: ` +
    `you can look things up and answer, and nothing more. If the task needs something created, ` +
    `sent, updated or deleted, do not attempt it; say in your answer that you cannot make changes ` +
    `for ${asker} and that ${owner} can do it or allow it.`
  );
}
