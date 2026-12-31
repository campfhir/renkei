import type { ReactNode } from 'react';
import ActivityFrame from './activity-tabs';

/**
 * Activity: what was used and what happened, a tab each
 * (activity-tabs.tsx). Usage is the page a person lands on; the pages
 * keep their own session guards.
 */
export default function ActivityLayout({ children }: { children: ReactNode }) {
  return <ActivityFrame>{children}</ActivityFrame>;
}
