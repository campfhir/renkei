/**
 * A project's decision log, and how a decision is made.
 *
 * What is put to a decision — an ask, or something written down by hand
 * — is voted on and then decided: accepted, rejected or deferred, with
 * why; or withdrawn before it is. The project manager or the product
 * owner records the outcome; either one is enough.
 *
 * The project says how a decision is accepted: by majority (more than
 * half of the team is for it), by plurality (more of those who voted are
 * for it than against) or unanimously (everyone on the team has voted
 * and nobody is against). The team is the project manager, the product
 * owner and the contributors. Stakeholders vote too, where the project
 * and the decision let them: their votes are shown beside the team's as
 * context and never count toward the rule. A follower has no vote.
 *
 * The rule is not a lock. Whoever decides may accept a decision its rule
 * does not carry, and then says why: the note stays on the decision.
 *
 * Pure: the decision and who is on the project are passed in.
 */

import { isRecord } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';
import { isTeam, type ProjectRole } from './roles';

export const DECISION_RULES = ['majority', 'plurality', 'unanimous'] as const;
export type DecisionRule = (typeof DECISION_RULES)[number];

export const isDecisionRule = (value: unknown): value is DecisionRule =>
  DECISION_RULES.some((rule) => rule === value);

export const RULE_LABEL: Record<DecisionRule, string> = {
  majority: 'Majority',
  plurality: 'Plurality',
  unanimous: 'Unanimous',
};

export const RULE_MEANS: Record<DecisionRule, string> = {
  majority: 'More than half of the team is for it.',
  plurality: 'More of those who voted are for it than against.',
  unanimous: 'Everyone on the team has voted and nobody is against.',
};

export const VOTES = ['for', 'against', 'abstain'] as const;
export type Vote = (typeof VOTES)[number];

export const isVote = (value: unknown): value is Vote => VOTES.some((vote) => vote === value);

export const VOTE_LABEL: Record<Vote, string> = {
  for: 'For',
  against: 'Against',
  abstain: 'Abstain',
};

export const DECISION_STATUSES = ['open', 'accepted', 'rejected', 'deferred', 'withdrawn'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export const isDecisionStatus = (value: unknown): value is DecisionStatus =>
  DECISION_STATUSES.some((status) => status === value);

export const DECISION_STATUS_LABEL: Record<DecisionStatus, string> = {
  open: 'To decide',
  accepted: 'Accepted',
  rejected: 'Rejected',
  deferred: 'Deferred',
  withdrawn: 'Withdrawn',
};

export const DECISION_TITLE_MAX_CHARS = 200;
export const DECISION_TEXT_MAX_CHARS = 2_000;
export const DEFERRED_UNTIL_MAX_CHARS = 120;

/** A decision as the screens show it. */
export interface DecisionView {
  id: string;
  /** What is being decided; null while the project's key does not open. */
  title: string | null;
  detail: string | null;
  /** The ask it came from, and who asked; null for one written down by hand. */
  requestId: string | null;
  askedBy: string | null;
  status: DecisionStatus;
  rule: DecisionRule;
  stakeholdersVote: boolean;
  reason: string | null;
  /** Why it was accepted although its rule was not met. */
  overrideNote: string | null;
  deferredUntil: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  raisedBy: string;
  raisedAt: string;
  /** The deliverable it became, while that exists. */
  deliverableId: string | null;
  votes: { subject: string; vote: Vote }[];
}

/** The project manager or the product owner records how a decision ended. */
export const canDecide = (role: ProjectRole): boolean =>
  role === 'manager' || role === 'product_owner';

/** Whether a decision still takes votes and an outcome: a deferred one is decided later. */
export const isUndecided = (decision: Pick<DecisionView, 'status'>): boolean =>
  decision.status === 'open' || decision.status === 'deferred';

export type Voting = 'team' | 'advisory';

/**
 * How this role votes on a decision: with the team, whose votes the rule
 * counts; as a stakeholder, for context; or not at all (null).
 */
export function votesAs(
  role: ProjectRole,
  decision: Pick<DecisionView, 'stakeholdersVote'>
): Voting | null {
  if (isTeam(role)) return 'team';
  return role === 'stakeholder' && decision.stakeholdersVote ? 'advisory' : null;
}

export interface Tally {
  for: number;
  against: number;
  abstain: number;
  /** Who may vote and has not yet. */
  waiting: number;
  /** Everyone who may vote. */
  of: number;
}

interface Voter {
  subject: string;
  role: ProjectRole;
}

function count(decision: Pick<DecisionView, 'votes'>, voters: readonly Voter[]): Tally {
  const cast = (vote: Vote): number =>
    voters.filter((voter) =>
      decision.votes.some((item) => item.subject === voter.subject && item.vote === vote)
    ).length;
  const tally = { for: cast('for'), against: cast('against'), abstain: cast('abstain') };
  return {
    ...tally,
    waiting: voters.length - tally.for - tally.against - tally.abstain,
    of: voters.length,
  };
}

/**
 * The votes on a decision by the people on the project today: the
 * team's, and the stakeholders' where they vote on it (null where they
 * do not). A vote by someone who has since left, or who no longer votes,
 * is not counted.
 */
export function tally(
  decision: Pick<DecisionView, 'votes' | 'stakeholdersVote'>,
  members: readonly Voter[]
): { team: Tally; stakeholders: Tally | null } {
  const voting = (as: Voting) => members.filter((member) => votesAs(member.role, decision) === as);
  return {
    team: count(decision, voting('team')),
    stakeholders: decision.stakeholdersVote ? count(decision, voting('advisory')) : null,
  };
}

/** How many of the team must be for it, under majority. */
const majorityOf = (team: number): number => Math.floor(team / 2) + 1;

/** Whether the team's votes carry the decision under its rule. */
export function ruleMet(rule: DecisionRule, team: Tally): boolean {
  if (rule === 'majority') return team.for >= majorityOf(team.of);
  if (rule === 'plurality') return team.for > team.against;
  return team.for > 0 && team.against === 0 && team.waiting === 0;
}

/** Where the vote stands against the rule, in a line. */
export function ruleLine(rule: DecisionRule, team: Tally): string {
  const met = ruleMet(rule, team);
  if (rule === 'majority')
    return met
      ? `Majority reached: ${team.for} of ${team.of} are for.`
      : `No majority yet: it needs ${majorityOf(team.of)} of ${team.of}.`;
  if (rule === 'plurality')
    return met
      ? `More are for than against: ${team.for} to ${team.against}.`
      : `Not more for than against: ${team.for} to ${team.against}.`;
  if (met) return 'Unanimous: nobody on the team is against.';
  if (team.against > 0) return `Not unanimous: ${team.against} against.`;
  return team.waiting > 0
    ? `Not unanimous yet: ${team.waiting} still to vote.`
    : 'Not unanimous yet: nobody is for it.';
}

/** The tally in words: "3 for · 1 against · 0 abstained · 1 not yet". */
export const tallyLine = (count: Tally): string =>
  [
    `${count.for} for`,
    `${count.against} against`,
    `${count.abstain} abstained`,
    ...(count.waiting > 0 ? [`${count.waiting} not yet`] : []),
  ].join(' · ');

/** Why this person may not vote on this decision, or null when they may. */
export function voteRefusal(
  role: ProjectRole,
  decision: Pick<DecisionView, 'status' | 'stakeholdersVote'>
): string | null {
  if (!isUndecided(decision)) return 'This was already decided.';
  if (votesAs(role, decision)) return null;
  return role === 'stakeholder'
    ? 'Stakeholders were left out of this vote.'
    : 'Followers read decisions and do not vote on them.';
}

/** Whoever raised it or asked for it takes it back before it is decided; so does whoever decides. */
export const canWithdraw = (
  decision: Pick<DecisionView, 'status' | 'raisedBy' | 'askedBy'>,
  viewer: { subject: string; role: ProjectRole }
): boolean =>
  isUndecided(decision) &&
  (canDecide(viewer.role) ||
    decision.raisedBy === viewer.subject ||
    decision.askedBy === viewer.subject);

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

const words = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null;

export interface NewDecision {
  title: string;
  detail: string | null;
  /** Leave the stakeholders out of this one; absent, the project's own setting holds. */
  stakeholdersVote?: boolean;
}

/** `{ title, detail?, stakeholdersVote? }`: something written down to be decided. */
export function readDecision(body: unknown): Read<NewDecision> {
  const title = isRecord(body) ? words(body.title, DECISION_TITLE_MAX_CHARS) : null;
  if (!isRecord(body) || !title) return refuse('Say what is being decided.');
  return {
    ok: true,
    value: {
      title,
      detail: words(body.detail, DECISION_TEXT_MAX_CHARS),
      ...(typeof body.stakeholdersVote === 'boolean'
        ? { stakeholdersVote: body.stakeholdersVote }
        : {}),
    },
  };
}

export type DecisionStep =
  | { step: 'vote'; vote: Vote }
  | {
      step: 'accept';
      reason: string | null;
      /** Why, when the rule is not met. */
      overrideNote: string | null;
      /** The deliverable it becomes, and where, when it becomes one. */
      deliverable: { name: string; milestoneId: string } | null;
    }
  | { step: 'reject'; reason: string }
  | { step: 'defer'; reason: string; until: string | null }
  | { step: 'withdraw' };

/**
 * `{ vote }` casts or changes a vote. `{ outcome: 'accept', reason?,
 * overrideNote?, name?, milestoneId? }`, `{ outcome: 'reject', reason }`
 * and `{ outcome: 'defer', reason, until? }` decide it; `{ outcome:
 * 'withdraw' }` takes it back.
 */
export function readDecisionStep(body: unknown): Read<DecisionStep> {
  if (!isRecord(body)) return refuse('Say what you decide.');
  if (body.vote !== undefined)
    return isVote(body.vote)
      ? { ok: true, value: { step: 'vote', vote: body.vote } }
      : refuse('Vote for, against, or abstain.');
  const reason = words(body.reason, DECISION_TEXT_MAX_CHARS);
  if (body.outcome === 'withdraw') return { ok: true, value: { step: 'withdraw' } };
  if (body.outcome === 'reject')
    return reason
      ? { ok: true, value: { step: 'reject', reason } }
      : refuse('Say why, so nobody is left guessing.');
  if (body.outcome === 'defer')
    return reason
      ? {
          ok: true,
          value: { step: 'defer', reason, until: words(body.until, DEFERRED_UNTIL_MAX_CHARS) },
        }
      : refuse('Say why it waits.');
  if (body.outcome !== 'accept') return refuse('Say what you decide.');
  const name = words(body.name, DECISION_TITLE_MAX_CHARS);
  if (name && (typeof body.milestoneId !== 'string' || !isUuid(body.milestoneId)))
    return refuse('Pick the milestone the deliverable belongs under.');
  return {
    ok: true,
    value: {
      step: 'accept',
      reason,
      overrideNote: words(body.overrideNote, DECISION_TEXT_MAX_CHARS),
      deliverable:
        name && typeof body.milestoneId === 'string'
          ? { name, milestoneId: body.milestoneId }
          : null,
    },
  };
}

/** What accepting needs said first when the rule is not met; null when it is, or the note is there. */
export const overrideRefusal = (met: boolean, overrideNote: string | null): string | null =>
  met || overrideNote
    ? null
    : 'The vote does not carry this under the project’s rule. Say why you accept it anyway.';

/** The undecided ones first, then the rest; each newest first, as they come. */
export const decisionsInOrder = <T extends Pick<DecisionView, 'status'>>(
  decisions: readonly T[]
): T[] => [
  ...decisions.filter((decision) => decision.status === 'open'),
  ...decisions.filter((decision) => decision.status !== 'open'),
];

/** How many decisions wait on a vote or an outcome. */
export const openDecisions = (decisions: readonly Pick<DecisionView, 'status'>[]): number =>
  decisions.filter((decision) => decision.status === 'open').length;
