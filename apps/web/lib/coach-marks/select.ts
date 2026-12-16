import type { CoachAnchor } from './anchors';
import type { CoachMarkProgressView, CoachMarkTour } from './types';

/**
 * why: the rules are pure, so the provider and the Tutorials page agree and a
 * test can pin them.
 */

export function toursFor(tours: readonly CoachMarkTour[], isOperator: boolean): CoachMarkTour[] {
  return tours.filter((tour) => tour.audience === 'everyone' || isOperator);
}

/**
 * invariant: a tour belongs on a page when every anchor it requires is
 * mounted (the components said so) and its path gate, if it has one, agrees.
 * A tour that requires nothing and gates nothing belongs everywhere: an
 * announcement rather than a walkthrough.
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
 * invariant: only a completion or a dismissal of the CURRENT version settles
 * a tour. A row from an older edition, or one still mid-way ('viewed'),
 * leaves it eligible to auto-start again.
 *
 * why: mid-way counts as unsettled because a tour abandoned by closing the
 * tab was never skipped, and should offer itself once more.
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
 * invariant: the first tour in registry order that qualifies wins, and none
 * starts when the person has auto-start off.
 */
export function pickAutoStartTour(input: {
  tours: readonly CoachMarkTour[];
  path: string;
  mounted: ReadonlySet<CoachAnchor>;
  isOperator: boolean;
  autoStart: boolean;
  progress: ReadonlyMap<string, CoachMarkProgressView>;
}): CoachMarkTour | null {
  if (!input.autoStart) return null;
  for (const tour of toursFor(input.tours, input.isOperator)) {
    if (!tour.autoStart || !isEligible(tour, input.path, input.mounted)) continue;
    if (isSettled(input.progress.get(tour.id), tour)) continue;
    return tour;
  }
  return null;
}

export type CoachMarkStateLabel =
  'Not started' | 'In progress' | 'Completed' | 'Skipped' | 'Updated';

/**
 * invariant: 'Updated' is a settled row from an older edition: they did see
 * it, and the tour has changed since.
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
