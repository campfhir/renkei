/**
 * A project's risks: what could go wrong, and what is being done about
 * it. Nobody picks low, medium or high: a risk is asked two plainer
 * things — how bad it would be, and how likely it is — and its level is
 * read off the two. A risk touches any of the plan's milestones and
 * deliverables, or none, and then it is about the whole project.
 * Everyone on a project reads its risks; everyone but a stakeholder
 * adds, changes and resolves them. Resolving says how it ended.
 */

import { isRecord } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';
import type { MilestoneView } from './plan';
import type { Read } from './requests';
import type { ProjectRole } from './roles';

export const RISK_TITLE_MAX_CHARS = 200;
export const RISK_NOTE_MAX_CHARS = 1_000;
export const MAX_RISK_TIES = 50;

/** How bad, and how likely: 1 to 3 each. */
export type RiskScale = 1 | 2 | 3;
export const RISK_SCALE: readonly RiskScale[] = [1, 2, 3];

export const SEVERITY_LABEL: Record<RiskScale, string> = {
  1: 'Minor',
  2: 'Serious',
  3: 'Severe',
};
/** What each answer means, so two people asked the same thing answer alike. */
export const SEVERITY_MEANS: Record<RiskScale, string> = {
  1: 'Minor: some extra work, no date moves.',
  2: 'Serious: a deliverable is late or comes out smaller.',
  3: 'Severe: a milestone or the date the project is due slips.',
};
export const LIKELIHOOD_LABEL: Record<RiskScale, string> = {
  1: 'Unlikely',
  2: 'Possible',
  3: 'Likely',
};

export const isRiskScale = (value: unknown): value is RiskScale =>
  value === 1 || value === 2 || value === 3;

export type RiskLevel = 'low' | 'medium' | 'high';
export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

/**
 * The level two answers make: how bad times how likely. 6 and up is
 * high (severe and at least possible, or serious and likely), 3 or 4 is
 * medium, anything less is low.
 */
export function riskLevel(severity: RiskScale, likelihood: RiskScale): RiskLevel {
  const score = severity * likelihood;
  return score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
}

/** "Severe if it happens · Likely": the two answers a level came from. */
export const madeOf = (risk: Pick<RiskView, 'severity' | 'likelihood'>): string =>
  `${SEVERITY_LABEL[risk.severity]} if it happens · ${LIKELIHOOD_LABEL[risk.likelihood]}`;

/** "Severe and likely makes this a high risk.": the level, as the form says it while it is filled in. */
export const levelLine = (severity: RiskScale, likelihood: RiskScale): string =>
  `${SEVERITY_LABEL[severity]} and ${LIKELIHOOD_LABEL[likelihood].toLowerCase()} makes this a ${riskLevel(severity, likelihood)} risk.`;

export type RiskStatus = 'open' | 'resolved';
export const isRiskStatus = (value: unknown): value is RiskStatus =>
  value === 'open' || value === 'resolved';

export interface RiskView {
  id: string;
  /** What could go wrong; null while the project's key does not open. */
  title: string | null;
  severity: RiskScale;
  likelihood: RiskScale;
  /** What is being done about it. */
  plan: string | null;
  /** Who is watching it; null while nobody is. */
  ownerSubject: string | null;
  status: RiskStatus;
  /** How it ended, once resolved. */
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  raisedBy: string;
  raisedAt: string;
  /** What it touches, in plan order; both empty when it is about the whole project. */
  milestoneIds: string[];
  deliverableIds: string[];
}

/** Everyone but a stakeholder adds, changes and resolves risks. */
export const canChangeRisks = (role: ProjectRole): boolean => role !== 'stakeholder';

const LEVEL_ORDER: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };
const levelOf = (risk: Pick<RiskView, 'severity' | 'likelihood'>): RiskLevel =>
  riskLevel(risk.severity, risk.likelihood);

/** The open risks, the highest first; among equals, as they were raised. */
export const openRisks = (risks: readonly RiskView[]): RiskView[] =>
  risks
    .filter((risk) => risk.status === 'open')
    .sort((a, b) => LEVEL_ORDER[levelOf(a)] - LEVEL_ORDER[levelOf(b)]);

/** The resolved ones, the latest resolved first. */
export const resolvedRisks = (risks: readonly RiskView[]): RiskView[] =>
  risks
    .filter((risk) => risk.status === 'resolved')
    .sort((a, b) => (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? ''));

/** The names of what a risk touches, milestones then deliverables; empty for the whole project. */
export function touches(
  risk: Pick<RiskView, 'milestoneIds' | 'deliverableIds'>,
  milestones: readonly MilestoneView[]
): string[] {
  return [
    ...milestones.filter((milestone) => risk.milestoneIds.includes(milestone.id)),
    ...milestones
      .flatMap((milestone) => milestone.deliverables)
      .filter((deliverable) => risk.deliverableIds.includes(deliverable.id)),
  ].map((item) => item.name);
}

/** The blocked deliverables an open risk touches, directly or through their milestone. */
export function holdingUp(
  risk: Pick<RiskView, 'status' | 'milestoneIds' | 'deliverableIds'>,
  milestones: readonly MilestoneView[]
): string[] {
  if (risk.status !== 'open') return [];
  return milestones.flatMap((milestone) =>
    milestone.deliverables
      .filter(
        (deliverable) =>
          deliverable.status === 'blocked' &&
          (risk.deliverableIds.includes(deliverable.id) || risk.milestoneIds.includes(milestone.id))
      )
      .map((deliverable) => deliverable.name)
  );
}

/** The open risks that touch one deliverable or its milestone, the highest first. */
export const risksOn = (
  risks: readonly RiskView[],
  deliverableId: string,
  milestoneId: string
): RiskView[] =>
  openRisks(risks).filter(
    (risk) => risk.deliverableIds.includes(deliverableId) || risk.milestoneIds.includes(milestoneId)
  );

// ——— what the routes accept ———

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null;

/** A list of ids: absent is undefined, a list of ids is itself without repeats, anything else null. */
function ids(value: unknown): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_RISK_TIES) return null;
  const named = value.filter((item): item is string => isUuid(item));
  return named.length === value.length ? [...new Set(named)] : null;
}

export interface RiskRequest {
  title: string;
  severity: RiskScale;
  likelihood: RiskScale;
  plan: string | null;
  ownerSubject: string | null;
  milestoneIds: string[];
  deliverableIds: string[];
}

const NO_TITLE = 'Say what could go wrong.';
const NO_SCALE = 'Say how bad it would be and how likely it is, 1 to 3 each.';
const NO_TIES = 'Name the milestones and deliverables it touches by their ids.';

export function readRisk(body: unknown): Read<RiskRequest> {
  if (!isRecord(body)) return refuse(NO_TITLE);
  const title = text(body.title, RISK_TITLE_MAX_CHARS);
  if (!title) return refuse(NO_TITLE);
  if (!isRiskScale(body.severity) || !isRiskScale(body.likelihood)) return refuse(NO_SCALE);
  const milestoneIds = ids(body.milestoneIds);
  const deliverableIds = ids(body.deliverableIds);
  if (milestoneIds === null || deliverableIds === null) return refuse(NO_TIES);
  return {
    ok: true,
    value: {
      title,
      severity: body.severity,
      likelihood: body.likelihood,
      plan: text(body.plan, RISK_NOTE_MAX_CHARS),
      ownerSubject: text(body.ownerSubject, 320),
      milestoneIds: milestoneIds ?? [],
      deliverableIds: deliverableIds ?? [],
    },
  };
}

/**
 * A change to a risk. `{ resolve: how it ended }` resolves it and
 * `{ reopen: true }` opens it again; anything else changes what it says,
 * absent fields staying as they are.
 */
export type RiskChange =
  | { step: 'resolve'; resolution: string }
  | { step: 'reopen' }
  | ({ step: 'edit' } & Partial<RiskRequest>);

export function readRiskChange(body: unknown): Read<RiskChange> {
  if (!isRecord(body)) return refuse('Say what to change.');
  if (body.resolve !== undefined) {
    const resolution = text(body.resolve, RISK_NOTE_MAX_CHARS);
    return resolution
      ? { ok: true, value: { step: 'resolve', resolution } }
      : refuse('Say how it ended, so the next person knows.');
  }
  if (body.reopen === true) return { ok: true, value: { step: 'reopen' } };
  const change: Partial<RiskRequest> = {};
  if (body.title !== undefined) {
    const title = text(body.title, RISK_TITLE_MAX_CHARS);
    if (!title) return refuse(NO_TITLE);
    change.title = title;
  }
  for (const key of ['severity', 'likelihood'] as const) {
    if (body[key] === undefined) continue;
    const value = body[key];
    if (!isRiskScale(value)) return refuse(NO_SCALE);
    change[key] = value;
  }
  if (body.plan !== undefined) change.plan = text(body.plan, RISK_NOTE_MAX_CHARS);
  if (body.ownerSubject !== undefined) change.ownerSubject = text(body.ownerSubject, 320);
  const milestoneIds = ids(body.milestoneIds);
  const deliverableIds = ids(body.deliverableIds);
  if (milestoneIds === null || deliverableIds === null) return refuse(NO_TIES);
  // What it touches is one answer: given either list, the other is empty unless given too.
  if (milestoneIds !== undefined || deliverableIds !== undefined) {
    change.milestoneIds = milestoneIds ?? [];
    change.deliverableIds = deliverableIds ?? [];
  }
  if (Object.keys(change).length === 0) return refuse('Say what to change.');
  return { ok: true, value: { step: 'edit', ...change } };
}
