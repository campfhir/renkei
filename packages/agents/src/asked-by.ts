/**
 * why: a bot works as its owner, on its owner's accounts, whoever asked. So
 * when the owner shares it, they say per person what that person's asking
 * may lead to (the share's "changes").
 *
 * invariant: what each choice means. 'deny': the bot only looks things up
 * for them; it is offered nothing that changes anything, has no teammate to
 * pass the task to, and is told to say so when asked for a change. 'ask':
 * it may prepare a change, and every one waits for the owner, whatever the
 * bot runs without asking for the owner themselves. 'allow': the bot's own
 * permissions apply, as if the owner had asked.
 *
 * invariant: that choice belongs to a person who "can ask it". What a
 * person who "can manage it" starts is a task from outside, which the
 * organization's policy lets wait (act-approval.ts). So is a task from a
 * person whose share has since lapsed or been taken away.
 *
 * invariant: beneath every standing the organization's rules hold: a locked
 * tool always waits, and a policy of 'all' makes everything wait.
 *
 * invariant: pure. The engine reads the share and asks here.
 */

/** invariant: the values of agent_access_grants.access. */
export type ShareAccess = 'ask' | 'manage';
/** invariant: the values of agent_access_grants.changes: what a person who can ask may set off. */
export type ShareChanges = 'deny' | 'ask' | 'allow';

export type AskerStanding =
  /** invariant: the owner, or nobody in particular (a schedule, an event): the bot's own rules. */
  | 'owner'
  /** invariant: a person who can manage it, or one with no share left: a task from outside. */
  | 'outside'
  | 'deny'
  | 'ask'
  | 'allow';

/**
 * invariant: null for the owner's own tasks and for a schedule, an event or
 * another bot. Only a task started by hand or from a chat has another asker.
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
  /** invariant: true only for a task started by hand or from a chat. */
  startedByOther: boolean;
  /** invariant: an unexpired share only; null when they hold none. */
  share: { access: ShareAccess; changes: ShareChanges } | null;
}): AskerStanding {
  if (!input.startedByOther) return 'owner';
  if (!input.share || input.share.access === 'manage') return 'outside';
  return input.share.changes;
}

/** invariant: false also takes away the teammates the bot could hand the task to. */
export function askerMayChange(standing: AskerStanding): boolean {
  return standing !== 'deny';
}

export function ownerDecidesFor(standing: AskerStanding): boolean {
  return standing === 'ask';
}

/**
 * invariant: null leaves it to how the run was started (a schedule, an
 * event).
 */
export function outsideFor(standing: AskerStanding): boolean | null {
  if (standing === 'owner') return null;
  return standing !== 'allow';
}

export function readOnlyAskerText(asker: string, owner: string): string {
  return (
    `This task was asked by ${asker}, not by ${owner}, whose bot you are. ` +
    `${owner} lets ${asker} ask you things but not have you change anything: ` +
    `you can look things up and answer, and nothing more. If the task needs something created, ` +
    `sent, updated or deleted, do not attempt it; say in your answer that you cannot make changes ` +
    `for ${asker} and that ${owner} can do it or allow it.`
  );
}
