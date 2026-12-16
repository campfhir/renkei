/**
 * invariant: a run's named values have two provenances. Builtins (`user.name`,
 * `user.email`, `today`) are resolved at run time from the identity spine and
 * the clock, and listed under "Facts" in the run's opening message. Trigger
 * inputs (`trigger.<key>`) are what the attached triggers provide (an email
 * trigger provides subject/body/from; an API trigger whatever inputs its author
 * named), and are listed fenced as untrusted under "What triggered this run".
 *
 * why: the builder lists both beside the instructions so an author knows what
 * the agent will be handed, and the drafting prompt names them so the
 * instructions it writes refer to them.
 */

export interface VariableDescriptor {
  /** example: 'user.email' or 'trigger.subject'. */
  name: string;
  /** example: "Your email". */
  label: string;
  description: string;
  source: 'builtin' | 'trigger';
}

export const BUILTIN_VARIABLES: VariableDescriptor[] = [
  {
    name: 'user.name',
    label: 'Your name',
    description: "The bot owner's display name.",
    source: 'builtin',
  },
  {
    name: 'user.email',
    label: 'Your email address',
    description: "The bot owner's email address.",
    source: 'builtin',
  },
  {
    name: 'today',
    label: "Today's date",
    description: 'The date the bot runs, e.g. 2026-08-16.',
    source: 'builtin',
  },
];

/**
 * security: the vars whose values came from outside the author's hand: the
 * trigger's payload (a mail, a message, an API caller's state). Only these
 * carry a stranger's words into the prompt as they were written.
 */
export function isUntrustedVariable(name: string): boolean {
  return name.startsWith('trigger.');
}
