/**
 * What a person's permissions allow them to be on a project.
 *
 * Whoever runs a project gives people roles on it; the organization says
 * how far that can go. Each project role needs some of the "In a
 * project" permissions (lib/permissions.ts), and a person can hold a
 * role only while they hold all it needs: their roles in the
 * organization are the ceiling, and the project manager works under it.
 * Someone given more on a project than they may now hold acts as the
 * most they may, and someone who may not even read one is not on it.
 *
 * Pure: the routes refuse by it (acting.ts, projects.ts) and the screens
 * lock by it (project-screen.model.ts).
 */

import { EVERYTHING, PERMISSIONS, type Permission } from '@/lib/permissions';
import { PROJECT_ROLES, type ProjectRole } from './roles';

const FOLLOWER: readonly Permission[] = ['project.read', 'project.ask'];
const STAKEHOLDER: readonly Permission[] = [...FOLLOWER, 'project.vote'];
const CONTRIBUTOR: readonly Permission[] = [
  ...STAKEHOLDER,
  'project.deliverables',
  'project.risks',
  'project.files',
];
const PRODUCT_OWNER: readonly Permission[] = [
  ...CONTRIBUTOR,
  'project.plan',
  'project.updates',
  'project.decide',
  'project.sign_off',
];
const MANAGER: readonly Permission[] = [...PRODUCT_OWNER, 'project.bots', 'project.people'];

/** What a person must hold to be given each role. Each role needs all the one below it does. */
export const ROLE_NEEDS: Record<ProjectRole, readonly Permission[]> = {
  follower: FOLLOWER,
  stakeholder: STAKEHOLDER,
  contributor: CONTRIBUTOR,
  product_owner: PRODUCT_OWNER,
  manager: MANAGER,
};

/** What this role needs that the person does not hold. */
export function missingFor(role: ProjectRole, held: readonly string[]): Permission[] {
  if (held.includes(EVERYTHING)) return [];
  return ROLE_NEEDS[role].filter((permission) => !held.includes(permission));
}

/** The roles this person may be given, in the order the app lists roles. */
export function rolesWithin(held: readonly string[]): ProjectRole[] {
  return PROJECT_ROLES.filter((role) => missingFor(role, held).length === 0);
}

/**
 * The role a person acts in: the one they were given while they may hold
 * it, else the most they may hold below it, else null: not on the
 * project at all.
 */
export function roleWithin(role: ProjectRole, held: readonly string[]): ProjectRole | null {
  // PROJECT_ROLES runs from the most a person can be to the least.
  const below = PROJECT_ROLES.slice(PROJECT_ROLES.indexOf(role));
  return below.find((each) => missingFor(each, held).length === 0) ?? null;
}

/** The permissions named, as a person reads them: "Update deliverables, Raise risks". */
export function permissionLabels(permissions: readonly string[]): string {
  return PERMISSIONS.filter((permission) => permissions.includes(permission.id))
    .map((permission) => permission.label)
    .join(', ');
}
