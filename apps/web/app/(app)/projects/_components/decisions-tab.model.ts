/**
 * The Decisions tab of a project: what is waiting to be decided, with
 * the votes on it, and the log of what was. The team's votes are counted
 * against the decision's rule; stakeholders' are shown beside them where
 * they vote. The project manager or product owner records how it ended:
 * accepting one its rule does not carry needs a note on why. The rules
 * are lib/projects/decisions.ts's, which the routes refuse by.
 */

import {
  canDecide,
  canWithdraw,
  isUndecided,
  overrideRefusal,
  ruleMet,
  tally,
  votesAs,
  type DecisionRule,
  type DecisionView,
  type Vote,
  type Voting,
} from '@/lib/projects/decisions';
import type { MemberView, ProjectView } from '@/lib/projects/plan';
import { canManagePeople, isTeam } from '@/lib/projects/roles';
import type { Call } from './project-screen.model';

export const DECISION_SHELVES = ['open', 'decided'] as const;
export type DecisionShelf = (typeof DECISION_SHELVES)[number];

export const DECISION_SHELF_LABEL: Record<DecisionShelf, string> = {
  open: 'To decide',
  decided: 'Decided',
};

export type Outcome = 'accept' | 'reject' | 'defer';

export const OUTCOME_LABEL: Record<Outcome, string> = {
  accept: 'Accept',
  reject: 'Reject',
  defer: 'Defer',
};

export type DecisionForm =
  /** Something written down to be decided. */
  | { kind: 'new'; title: string; detail: string; stakeholdersVote: boolean }
  /** How one ended, as it is being recorded. */
  | {
      kind: 'decide';
      decisionId: string;
      outcome: Outcome;
      reason: string;
      /** Why it is accepted although its rule is not met. */
      overrideNote: string;
      /** When a deferred one comes back, in words. */
      until: string;
      /** The deliverable an accepted one becomes; empty for none. */
      name: string;
      milestoneId: string;
    }
  /** Who voted, and how. */
  | { kind: 'voters'; decisionId: string }
  /** How the project decides. */
  | { kind: 'rules'; rule: DecisionRule; stakeholdersVote: boolean };

export interface DecisionsState {
  shelf: DecisionShelf;
  form: DecisionForm | null;
}

export type DecisionsAction =
  | { type: 'shelfChosen'; shelf: DecisionShelf }
  | { type: 'opened'; form: DecisionForm }
  | { type: 'edited'; field: string; value: string | boolean }
  | { type: 'closed' }
  | { type: 'saved' };

export const initDecisions = (): DecisionsState => ({ shelf: 'open', form: null });

export function decisionsReducer(state: DecisionsState, action: DecisionsAction): DecisionsState {
  switch (action.type) {
    case 'shelfChosen':
      return { ...state, shelf: action.shelf };
    case 'opened':
      return { ...state, form: action.form };
    case 'edited':
      // A form takes only the fields it has.
      return state.form && action.field in state.form
        ? { ...state, form: { ...state.form, [action.field]: action.value } }
        : state;
    case 'closed':
    case 'saved':
      return { ...state, form: null };
  }
}

/** The decisions behind each chip: waiting ones oldest first, decided ones newest first. */
export function shownDecisions(project: Pick<ProjectView, 'decisions'>): {
  open: DecisionView[];
  decided: DecisionView[];
} {
  const at = (decision: DecisionView) => decision.decidedAt ?? decision.raisedAt;
  return {
    open: project.decisions
      .filter(isUndecided)
      .sort((a, b) => a.raisedAt.localeCompare(b.raisedAt)),
    decided: project.decisions
      .filter((decision) => !isUndecided(decision))
      .sort((a, b) => at(b).localeCompare(at(a))),
  };
}

type Viewed = Pick<ProjectView, 'myRole' | 'closed' | 'members'>;

export interface DecisionOffers {
  /** How this person votes on it: with the team, as a stakeholder, or not at all. */
  votes: Voting | null;
  /** What they voted, if they have. */
  myVote: Vote | null;
  /** Record how it ended. */
  decide: boolean;
  withdraw: boolean;
}

export function decisionOffers(
  project: Viewed,
  me: string,
  decision: DecisionView
): DecisionOffers {
  const live = isUndecided(decision) && !project.closed;
  return {
    votes: live ? votesAs(project.myRole, decision) : null,
    myVote: decision.votes.find((vote) => vote.subject === me)?.vote ?? null,
    decide: live && canDecide(project.myRole),
    withdraw: live && canWithdraw(decision, { subject: me, role: project.myRole }),
  };
}

/** Writing something down to be decided is the team's. */
export const mayRaise = (project: Pick<ProjectView, 'myRole' | 'closed'>): boolean =>
  !project.closed && isTeam(project.myRole);

/** How the project decides is the project manager's to say. */
export const maySetRules = (project: Pick<ProjectView, 'myRole' | 'closed'>): boolean =>
  !project.closed && canManagePeople(project.myRole);

/** Whether the team's votes carry this decision under its rule. */
export const carried = (decision: DecisionView, members: readonly MemberView[]): boolean =>
  ruleMet(decision.rule, tally(decision, members).team);

export interface VoterRow {
  subject: string;
  name: string;
  as: Voting;
  vote: Vote | null;
}

/** Everyone who votes on a decision and what each said: the team first, each as they joined. */
export function voters(decision: DecisionView, members: readonly MemberView[]): VoterRow[] {
  const rows = members.flatMap((member) => {
    const as = votesAs(member.role, decision);
    if (!as) return [];
    const vote = decision.votes.find((item) => item.subject === member.subject)?.vote ?? null;
    return [{ subject: member.subject, name: member.name, as, vote }];
  });
  return [...rows.filter((row) => row.as === 'team'), ...rows.filter((row) => row.as !== 'team')];
}

const decisionUrl = (projectId: string, decisionId: string): string =>
  `/api/projects/${projectId}/decisions/${decisionId}`;

export const voteCall = (projectId: string, decisionId: string, vote: Vote): Call => ({
  url: decisionUrl(projectId, decisionId),
  method: 'PATCH',
  body: { vote },
});

export const withdrawCall = (projectId: string, decisionId: string): Call => ({
  url: decisionUrl(projectId, decisionId),
  method: 'PATCH',
  body: { outcome: 'withdraw' },
});

/** Why the open form cannot be sent yet; null when it can. `met` is whether the rule carries it. */
export function formProblem(form: DecisionForm, met: boolean): string | null {
  if (form.kind === 'new') return form.title.trim() ? null : 'Say what is to be decided.';
  if (form.kind !== 'decide') return null;
  if (form.outcome === 'reject')
    return form.reason.trim() ? null : 'Say why, so nobody is left guessing.';
  if (form.outcome === 'defer') return form.reason.trim() ? null : 'Say why it waits.';
  if (form.name.trim() && !form.milestoneId) return 'Add a milestone to the plan first.';
  return overrideRefusal(met, form.overrideNote.trim() || null);
}

/** The open form as its route takes it; null while it cannot be sent. */
export function formCall(state: DecisionsState, projectId: string, met: boolean): Call | null {
  const form = state.form;
  if (!form || form.kind === 'voters' || formProblem(form, met)) return null;
  if (form.kind === 'rules')
    return {
      url: `/api/projects/${projectId}`,
      method: 'PATCH',
      body: { decisionRule: form.rule, stakeholdersVote: form.stakeholdersVote },
    };
  if (form.kind === 'new') {
    const detail = form.detail.trim();
    return {
      url: `/api/projects/${projectId}/decisions`,
      method: 'POST',
      body: {
        title: form.title.trim(),
        ...(detail ? { detail } : {}),
        stakeholdersVote: form.stakeholdersVote,
      },
    };
  }
  const reason = form.reason.trim();
  const body =
    form.outcome === 'accept'
      ? {
          outcome: 'accept',
          ...(reason ? { reason } : {}),
          // The note is sent only when the rule is being overridden.
          ...(!met ? { overrideNote: form.overrideNote.trim() } : {}),
          ...(form.name.trim() ? { name: form.name.trim(), milestoneId: form.milestoneId } : {}),
        }
      : form.outcome === 'defer'
        ? { outcome: 'defer', reason, ...(form.until.trim() ? { until: form.until.trim() } : {}) }
        : { outcome: 'reject', reason };
  return { url: decisionUrl(projectId, form.decisionId), method: 'PATCH', body };
}
