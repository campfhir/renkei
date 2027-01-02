/**
 * What a person's permissions allow them to be in a space someone shares
 * with them: the same ceiling a project has (lib/projects/ceiling.ts).
 * Someone shared a space to edit who may only read one reads it, and
 * someone who may not read one does not have it. Sharing a space at all
 * is the owner's, while they may manage a space's people.
 */

import { EVERYTHING, type Permission } from '@/lib/permissions';

type GrantRole = 'viewer' | 'editor';

/** What a person must hold to be given each role in a space. */
export const SPACE_ROLE_NEEDS: Record<GrantRole, readonly Permission[]> = {
  viewer: ['space.read'],
  editor: ['space.read', 'space.chat', 'space.files', 'space.instructions', 'space.bots'],
};

/** What the owner must hold to share their space. */
export const SPACE_SHARING: Permission = 'space.people';

export function missingForSpace(role: GrantRole, held: readonly string[]): Permission[] {
  if (held.includes(EVERYTHING)) return [];
  return SPACE_ROLE_NEEDS[role].filter((permission) => !held.includes(permission));
}

/** The role a person acts in: the one they were given, else reading, else none. */
export function spaceRoleWithin(role: GrantRole, held: readonly string[]): GrantRole | null {
  if (missingForSpace(role, held).length === 0) return role;
  return missingForSpace('viewer', held).length === 0 ? 'viewer' : null;
}

export const mayShareSpace = (held: readonly string[]): boolean =>
  held.includes(EVERYTHING) || held.includes(SPACE_SHARING);
