/**
 * The Projects page's list: every project the person is on, once, under
 * what they are on it as. A sponsor is not a role of its own: someone
 * who reads along and is named a sponsor is listed as one.
 */

import type { ProjectRole } from './roles';

export const LIST_GROUPS = [
  'manager',
  'contributor',
  'product_owner',
  'sponsor',
  'stakeholder',
  'follower',
] as const;
export type ListGroup = (typeof LIST_GROUPS)[number];

export const LIST_GROUP_LABEL: Record<ListGroup, string> = {
  manager: 'Project manager',
  contributor: 'Contributor',
  product_owner: 'Product owner',
  sponsor: 'Sponsor',
  stakeholder: 'Stakeholder',
  follower: 'Follower',
};

interface Listed {
  myRole: ProjectRole;
  sponsors: readonly string[];
}

/** What a project is listed under for this person. */
export const listGroupOf = (project: Listed, me: string): ListGroup =>
  (project.myRole === 'stakeholder' || project.myRole === 'follower') &&
  project.sponsors.includes(me)
    ? 'sponsor'
    : project.myRole;

/** The projects under each heading, in the headings' order; a heading with none is left out. */
export function groupedByRole<T extends Listed>(
  projects: readonly T[],
  me: string
): { group: ListGroup; projects: T[] }[] {
  return LIST_GROUPS.map((group) => ({
    group,
    projects: projects.filter((project) => listGroupOf(project, me) === group),
  })).filter((entry) => entry.projects.length > 0);
}
