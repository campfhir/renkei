'use client';

/**
 * why: two contexts, apart so that a component which only carries an anchor
 * does not re-render every time a tour advances.
 *
 * invariant: the engine decides where a tour belongs from the set of registered
 * anchors, never from a selector query or a path pattern, and the overlay finds
 * a step's target in it. The register function is stable for the life of the
 * provider.
 */

import { createContext, useContext } from 'react';
import type { CoachAnchor } from '@/lib/coach-marks/anchors';
import type { CoachMarkProgressView } from '@/lib/coach-marks/types';

export type RegisterAnchor = (name: CoachAnchor, element: Element) => () => void;

export const CoachAnchorContext = createContext<RegisterAnchor | null>(null);

export interface CoachMarkContextValue {
  active: { tourId: string; index: number } | null;
  /** invariant: null between tours and on a step without a target. */
  activeTarget: CoachAnchor | null;
  /** invariant: the org's switch: off, no tour runs for anyone and the Tutorials door is closed. */
  enabled: boolean;
  autoStart: boolean;
  progress: ReadonlyMap<string, CoachMarkProgressView>;

  mounted: ReadonlySet<CoachAnchor>;
  startTour: (tourId: string) => void;

  setAutoStart: (value: boolean) => Promise<boolean>;
}

export const CoachMarkContext = createContext<CoachMarkContextValue | null>(null);

export function useCoachMarks(): CoachMarkContextValue {
  const value = useContext(CoachMarkContext);
  if (!value) throw new Error('useCoachMarks must be used inside CoachMarkProvider');
  return value;
}
