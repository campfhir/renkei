import type { CoachAnchor } from './anchors';
import { has, mayUse } from '@/lib/permissions';
import type { CoachMarkProgressView, CoachMarkStep, CoachMarkTour } from './types';

/**
 * The rules for which tour shows, and what a tour's state is called — pure,
 * so the provider and the Tutorials page agree and a test can pin them.
 */

/**
 * A step as this person takes it: as written when they hold what it
 * speaks of, reworded (`otherwise`) when they do not, and null, left
 * out, when it has no other wording or walks to a page they may not open.
 */
function stepFor(step: CoachMarkStep, held: readonly string[]): CoachMarkStep | null {
  if (step.path && !mayUse(held, step.path)) return null;
  if ((step.needs ?? []).every((permission) => has(held, permission))) return step;
  return step.otherwise ? { ...step, ...step.otherwise } : null;
}

/**
 * A tour as this person takes it, or null when it is not theirs: an
 * operator's tour is an operator's alone, and they must be able to come
 * to the page it starts on. The steps are the ones that are about
 * something they have; a tour with none left is not shown. `held` is the
 * permissions their session carries.
 */
export function tourFor(tour: CoachMarkTour, held: readonly string[]): CoachMarkTour | null {
  if (tour.audience === 'operators' && !has(held, 'organization.manage')) return null;
  if (!mayUse(held, tour.startPath)) return null;
  const steps = tour.steps.flatMap((step) => stepFor(step, held) ?? []);
  if (steps.length === 0) return null;
  // The registry's own object while nothing was left out or reworded.
  return steps.every((step, index) => step === tour.steps[index]) &&
    steps.length === tour.steps.length
    ? tour
    : { ...tour, steps };
}

/** Every tour this person may see, as they take it, in registry order. */
export function toursFor(
  tours: readonly CoachMarkTour[],
  held: readonly string[]
): CoachMarkTour[] {
  return tours.flatMap((tour) => tourFor(tour, held) ?? []);
}

/**
 * Whether the page in front of the person is one this tour belongs on:
 * every anchor it requires is mounted (the components said so), and its
 * path gate, if it has one, agrees. A tour that requires nothing and gates
 * nothing belongs everywhere — an announcement rather than a walkthrough.
 */
export function isEligible(
  tour: CoachMarkTour,
  path: string,
  mounted: ReadonlySet<CoachAnchor>
): boolean {
  if (tour.matches && !tour.matches(path)) return false;
  return (tour.requires ?? []).every((anchor) => mounted.has(anchor));
}

/**
 * Whether this person's row settles the tour at its CURRENT version: a
 * completion or a dismissal of this edition. A row from an older edition,
 * or one still mid-way ('viewed'), leaves the tour eligible to auto-start
 * again — mid-way because a tour abandoned by closing the tab was never
 * skipped, and should offer itself once more.
 */
export function isSettled(
  progress: CoachMarkProgressView | undefined,
  tour: Pick<CoachMarkTour, 'version'>
): boolean {
  if (!progress) return false;
  if (progress.version < tour.version) return false;
  return progress.status === 'completed' || progress.status === 'dismissed';
}

/**
 * The tour to start unasked on this page, or null: the first, in registry
 * order, that auto-starts, belongs here, is for this person, and is not
 * settled — and only when they have auto-start on at all.
 */
export function pickAutoStartTour(input: {
  tours: readonly CoachMarkTour[];
  path: string;
  mounted: ReadonlySet<CoachAnchor>;
  held: readonly string[];
  autoStart: boolean;
  progress: ReadonlyMap<string, CoachMarkProgressView>;
}): CoachMarkTour | null {
  if (!input.autoStart) return null;
  for (const tour of toursFor(input.tours, input.held)) {
    if (!tour.autoStart || !isEligible(tour, input.path, input.mounted)) continue;
    if (isSettled(input.progress.get(tour.id), tour)) continue;
    return tour;
  }
  return null;
}

export type CoachMarkStateLabel =
  'Not started' | 'In progress' | 'Completed' | 'Skipped' | 'Updated';

/**
 * What the Tutorials page calls a tour's state. 'Updated' is a settled row
 * from an older edition: they did see it, and the tour has changed since.
 */
export function stateLabel(
  progress: CoachMarkProgressView | undefined,
  tour: Pick<CoachMarkTour, 'version'>
): CoachMarkStateLabel {
  if (!progress) return 'Not started';
  if (progress.version < tour.version && progress.status !== 'viewed') return 'Updated';
  switch (progress.status) {
    case 'completed':
      return 'Completed';
    case 'dismissed':
      return 'Skipped';
    default:
      return 'In progress';
  }
}
