import type { CoachAnchor } from './anchors';

/**
 * why: pure shapes, no React and no database, so the registry, the selection
 * rules and the progress reducer can each be unit-tested on their own and the
 * worker could one day read the registry too.
 */

/** invariant: the side of its target a step's card prefers; 'auto' picks the roomiest. */
export type CoachMarkPlacement = 'top' | 'bottom' | 'left' | 'right' | 'auto';

export interface CoachMarkStep {
  /** invariant: stable within the tour; recorded nowhere, used for React keys and tests. */
  id: string;
  title: string;
  /** invariant: plain prose, one or two sentences: a coach mark is a caption, not a page. */
  body: string;
  /**
   * invariant: absent, the card sits centred with no spotlight: an intro or a
   * wrap-up. A target that is not on the page (a button only some orgs have)
   * degrades to the same. One the menu carries is brought on screen for the
   * step: the drawer opens on a phone, a hidden column comes back on a
   * desktop.
   */
  target?: CoachAnchor;
  placement?: CoachMarkPlacement;
  /**
   * invariant: slug-relative, and set only when it differs from the tour's
   * start path. The engine navigates there when the step is reached, so a
   * tour may walk through a workflow across pages.
   */
  path?: string;
}

/** invariant: the Tutorials page groups the tours under these, in this order. */
export const COACH_MARK_AREAS = [
  'Getting started',
  'Workspace',
  'Chat',
  'Your account',
  'Connectors',
  'Organization',
] as const;
export type CoachMarkArea = (typeof COACH_MARK_AREAS)[number];

export interface CoachMarkTour {
  /** invariant: recorded in `coach_mark_progress.tour_id`. Never reuse one. */
  id: string;
  area: CoachMarkArea;
  /**
   * invariant: bump when the tour changes enough that people who finished the
   * old one should see it again (a reworked feature). Progress at an older
   * version reads as unseen for auto-start, and as "Updated" on the Tutorials
   * page.
   */
  version: number;
  title: string;
  description: string;
  /** invariant: slug-relative: '/' for home, '/agents'… Replay goes here. */
  startPath: string;
  /**
   * invariant: off means Tutorials-page only, for a tour that is reference
   * material rather than a first-run greeting.
   */
  autoStart: boolean;
  /**
   * invariant: the anchors that must be on screen for this tour to belong
   * here. A tour with no requirements belongs everywhere `matches` allows.
   *
   * why: the components carrying them register with the engine as they mount
   * (`useCoachAnchor`), so "is this the agents page, and has it rendered" is
   * a set lookup, never a selector query or a path pattern.
   */
  requires?: CoachAnchor[];
  /**
   * invariant: an extra gate on the slug-relative path, for a tour whose
   * anchors alone do not pin it down (the nav's are on every page). Rarely
   * needed.
   */
  matches?: (path: string) => boolean;
  /** invariant: an operator-only tour never appears for anyone else. */
  audience: 'everyone' | 'operators';
  steps: CoachMarkStep[];
}

export type CoachMarkStatus = 'viewed' | 'completed' | 'dismissed';

export interface CoachMarkProgressView {
  tourId: string;
  version: number;
  status: CoachMarkStatus;
  /** invariant: 0-based, the furthest reached this time through. */
  stepReached: number;
  stepsTotal: number;
  viewCount: number;
  completedCount: number;
  dismissedCount: number;
  /** invariant: ISO timestamps. */
  firstViewedAt: string;
  lastViewedAt: string;
  completedAt: string | null;
  dismissedAt: string | null;
  /**
   * invariant: the browser's clock on the latest report applied, ISO; older
   * reports are stragglers.
   */
  reportedAt: string;
}

export type CoachMarkEvent = 'viewed' | 'step' | 'completed' | 'dismissed';
