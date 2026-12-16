/**
 * invariant: a person's bot works as that person: on their accounts,
 * sealed under their key, its spending theirs, a change it prepares theirs
 * to approve. An organization's bot has `org:bots` where the owner's
 * subject would be. Any admin may change it, and the admin opens it to the
 * people and groups who may ask it (its audience).
 *
 * invariant: who a task is for is the person who asked: by hand, from a
 * chat, or through their own bot handing the work on. A schedule or an
 * event is for nobody. The spending is that person's; with nobody, the
 * organization's alone. That person approves a change it prepares; with
 * nobody, any admin.
 *
 * security: it works through the organization's connector accounts only,
 * never a person's own connection, so nothing that is one person's (their
 * mail, their calendar, their messages) is within its reach.
 *
 * security: it may hand work to another of the organization's bots, and to
 * a person's bot only when the task came to it from that person's bot. A
 * bot the organization set going by itself never turns round and puts a
 * person's bot to work.
 *
 * security: it keeps nothing of its own accord. A person's bot writes down
 * what future runs need, and what it writes is its owner's. An
 * organization's bot works for one person now and another next, so a note
 * it took for one would be read back to the other: it takes none, in its
 * memory or in its knowledge notes. What it knows from one task to the
 * next is what an admin wrote on its page.
 *
 * invariant: pure. The engine and the web app read the rows and ask here.
 */

/** invariant: stands where the owner's subject would, for every bot the organization owns. */
export const ORGANIZATION_BOT_SUBJECT = 'org:bots';

export function isOrganizationBot(ownerSubject: string): boolean {
  return ownerSubject === ORGANIZATION_BOT_SUBJECT;
}

/**
 * invariant: covers both its memory and its knowledge notes. A person's
 * bot may write them, an organization's never does (above).
 */
export function keepsItsOwnNotes(ownerSubject: string): boolean {
  return !isOrganizationBot(ownerSubject);
}

/** invariant: agents.subjects and agents.idp_groups. */
export interface BotAudience {
  subjects: readonly string[];
  groups: readonly string[];
}

/** invariant: the groups are the ones their last sign-in carried. */
export interface BotAsker {
  subject: string;
  groups: readonly string[];
}

export function isOpenTo(audience: BotAudience, person: BotAsker): boolean {
  if (audience.subjects.includes(person.subject)) return true;
  return audience.groups.some((group) => person.groups.includes(group));
}

export interface RunOwnership {
  ownerSubject: string;
  triggeredBySubject: string | null;
}

/**
 * invariant: null when nobody asked (a schedule, an event, another
 * system). Null for a person's bot too: who that works for is its owner,
 * and asked-by.ts says what somebody else's asking changes.
 */
export function personAskedFor(run: RunOwnership): string | null {
  if (!isOrganizationBot(run.ownerSubject)) return null;
  const person = run.triggeredBySubject;
  return person === null || person.startsWith('org:') ? null : person;
}

export function spenderOf(run: RunOwnership): string {
  return personAskedFor(run) ?? run.ownerSubject;
}

/**
 * invariant: whose card a change the run prepares, or a question it asks,
 * lands on. `org:bots` is every admin's: the web app shows such a card to
 * any of them.
 */
export function deciderOf(run: RunOwnership): string {
  return personAskedFor(run) ?? run.ownerSubject;
}

/**
 * invariant: `handedOnFor` is the person whose bot handed this task to an
 * organization's bot, when one did (the nearest person's bot up the
 * chain); null for a task the organization's bot was set going on by a
 * person directly, a schedule or an event.
 *
 * security: an organization's bot as a person's teammate must also be open
 * to that person; the caller checks that with `isOpenTo`.
 */
export function mayHandTo(input: {
  fromOwner: string;
  toOwner: string;
  handedOnFor: string | null;
}): boolean {
  if (isOrganizationBot(input.toOwner)) return true;
  if (!isOrganizationBot(input.fromOwner)) return input.toOwner === input.fromOwner;
  return input.handedOnFor !== null && input.toOwner === input.handedOnFor;
}
