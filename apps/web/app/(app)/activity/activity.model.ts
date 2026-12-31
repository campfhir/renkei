/**
 * Activity's two tabs, with no React: what the row lists and which one a
 * path is on. Usage is the page itself (`/activity`) and Log is a page
 * under it, so each has an address a link, a tour and Back can land on.
 * activity-tabs.tsx draws from this. Tested in activity.model.test.ts.
 */

export const ACTIVITY_PATH = '/activity';

export type ActivityTab = 'usage' | 'log';

export interface ActivityTabPlace {
  id: ActivityTab;
  label: string;
  href: string;
}

/** The tabs, left to right: what was used, then what happened. */
export const ACTIVITY_TABS: readonly ActivityTabPlace[] = [
  { id: 'usage', label: 'Usage', href: ACTIVITY_PATH },
  { id: 'log', label: 'Log', href: `${ACTIVITY_PATH}/log` },
];

/** The tab a path is on: Log on its page or anything under it, Usage otherwise. */
export function currentTab(pathname: string): ActivityTab {
  const path = pathname.replace(/\/+$/, '');
  const log = `${ACTIVITY_PATH}/log`;
  return path === log || path.startsWith(`${log}/`) ? 'log' : 'usage';
}
