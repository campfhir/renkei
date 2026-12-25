/**
 * The Risks tab of a project: the open risks, the highest first, and the
 * resolved ones behind a second chip. Everyone on the project reads
 * them; everyone but a stakeholder raises one, changes it and resolves
 * it with a line on how it ended.
 *
 * A risk's form asks how bad it would be and how likely it is, and
 * shows the level the two make as they are picked: nobody chooses low,
 * medium or high. What it touches is any of the plan's milestones and
 * deliverables, or none, for the whole project.
 */

import type { MilestoneView, ProjectView } from '@/lib/projects/plan';
import {
  canChangeRisks,
  openRisks,
  resolvedRisks,
  type RiskScale,
  type RiskView,
} from '@/lib/projects/risks';
import { canChangePlan } from '@/lib/projects/roles';
import type { Call } from './project-screen.model';

/** Which risks the tab is showing. */
export type RiskShelf = 'open' | 'resolved';

export interface RiskForm {
  /** The risk being changed; null for a new one. */
  id: string | null;
  title: string;
  /** How bad and how likely; null until the person has answered. */
  severity: RiskScale | null;
  likelihood: RiskScale | null;
  /** What it touches, as the box holds it (`tieOptions`). */
  ties: string[];
  plan: string;
  ownerSubject: string;
}

export interface RisksState {
  shelf: RiskShelf;
  form: RiskForm | null;
  /** The risk being resolved, and how it ended as typed. */
  resolving: { id: string; note: string } | null;
}

export type RisksAction =
  | { type: 'shelfChosen'; shelf: RiskShelf }
  /** Add a risk was pressed; `watcher` is who is offered to watch it. */
  | { type: 'addOpened'; watcher: string }
  | { type: 'editOpened'; risk: RiskView }
  | { type: 'fieldChanged'; field: 'title' | 'plan' | 'ownerSubject'; value: string }
  | { type: 'scaleChosen'; scale: 'severity' | 'likelihood'; value: RiskScale }
  | { type: 'tiesChanged'; ties: string[] }
  | { type: 'resolveOpened'; id: string }
  | { type: 'resolveTyped'; note: string }
  /** The form or the resolving was put away. */
  | { type: 'closed' }
  /** A call went through: the tab shows what the server holds. */
  | { type: 'saved' };

export const initRisks = (): RisksState => ({ shelf: 'open', form: null, resolving: null });

const MILESTONE = 'm:';
const DELIVERABLE = 'd:';

export function risksReducer(state: RisksState, action: RisksAction): RisksState {
  switch (action.type) {
    case 'shelfChosen':
      return { ...state, shelf: action.shelf, resolving: null };
    case 'addOpened':
      return {
        ...state,
        resolving: null,
        form: {
          id: null,
          title: '',
          severity: null,
          likelihood: null,
          ties: [],
          plan: '',
          ownerSubject: action.watcher,
        },
      };
    case 'editOpened': {
      const { risk } = action;
      return {
        ...state,
        resolving: null,
        form: {
          id: risk.id,
          title: risk.title ?? '',
          severity: risk.severity,
          likelihood: risk.likelihood,
          ties: [
            ...risk.milestoneIds.map((id) => MILESTONE + id),
            ...risk.deliverableIds.map((id) => DELIVERABLE + id),
          ],
          plan: risk.plan ?? '',
          ownerSubject: risk.ownerSubject ?? '',
        },
      };
    }
    case 'fieldChanged':
      return state.form
        ? { ...state, form: { ...state.form, [action.field]: action.value } }
        : state;
    case 'scaleChosen':
      return state.form
        ? { ...state, form: { ...state.form, [action.scale]: action.value } }
        : state;
    case 'tiesChanged':
      return state.form ? { ...state, form: { ...state.form, ties: action.ties } } : state;
    case 'resolveOpened':
      return { ...state, form: null, resolving: { id: action.id, note: '' } };
    case 'resolveTyped':
      return state.resolving
        ? { ...state, resolving: { ...state.resolving, note: action.note } }
        : state;
    case 'closed':
      return { ...state, form: null, resolving: null };
    case 'saved':
      return { ...state, form: null, resolving: null };
  }
}

type Looked = Pick<ProjectView, 'id' | 'myRole' | 'risks'>;

export interface RiskOffers {
  /** Raise one, change one, resolve it and open it again. */
  change: boolean;
  /** Take one off, as raised by mistake. */
  remove: boolean;
}

export const riskOffers = (project: Pick<ProjectView, 'myRole'>): RiskOffers => ({
  change: canChangeRisks(project.myRole),
  remove: canChangePlan(project.myRole),
});

/** The risks the chosen chip shows, and how many each chip holds. */
export function shownRisks(
  state: Pick<RisksState, 'shelf'>,
  project: Pick<ProjectView, 'risks'>
): { risks: RiskView[]; open: number; resolved: number } {
  const open = openRisks(project.risks);
  const resolved = resolvedRisks(project.risks);
  return {
    risks: state.shelf === 'open' ? open : resolved,
    open: open.length,
    resolved: resolved.length,
  };
}

/** What a risk can touch: every milestone, then every deliverable with the milestone it is under. */
export function tieOptions(
  milestones: readonly MilestoneView[]
): { id: string; label: string; note?: string }[] {
  return [
    ...milestones.map((milestone) => ({
      id: MILESTONE + milestone.id,
      label: milestone.name,
      note: 'milestone',
    })),
    ...milestones.flatMap((milestone) =>
      milestone.deliverables.map((deliverable) => ({
        id: DELIVERABLE + deliverable.id,
        label: deliverable.name,
        note: milestone.name,
      }))
    ),
  ];
}

const tied = (ties: readonly string[], prefix: string): string[] =>
  ties.filter((tie) => tie.startsWith(prefix)).map((tie) => tie.slice(prefix.length));

/** Saving the form; null until it says what could go wrong, how bad and how likely. */
export function saveCall(state: RisksState, project: Looked): Call | null {
  const { form } = state;
  if (!form || !riskOffers(project).change) return null;
  const title = form.title.trim();
  if (!title || form.severity === null || form.likelihood === null) return null;
  const body = {
    title,
    severity: form.severity,
    likelihood: form.likelihood,
    milestoneIds: tied(form.ties, MILESTONE),
    deliverableIds: tied(form.ties, DELIVERABLE),
    plan: form.plan.trim() || null,
    ownerSubject: form.ownerSubject || null,
  };
  const base = `/api/projects/${project.id}/risks`;
  return form.id
    ? { method: 'PATCH', url: `${base}/${form.id}`, body }
    : { method: 'POST', url: base, body };
}

/** Resolving, once it says how it ended. */
export function resolveCall(state: RisksState, project: Looked): Call | null {
  const { resolving } = state;
  const note = resolving?.note.trim();
  if (!resolving || !note || !riskOffers(project).change) return null;
  return {
    method: 'PATCH',
    url: `/api/projects/${project.id}/risks/${resolving.id}`,
    body: { resolve: note },
  };
}

export const reopenCall = (project: Looked, riskId: string): Call => ({
  method: 'PATCH',
  url: `/api/projects/${project.id}/risks/${riskId}`,
  body: { reopen: true },
});

export const removeCall = (project: Looked, riskId: string): Call => ({
  method: 'DELETE',
  url: `/api/projects/${project.id}/risks/${riskId}`,
});
