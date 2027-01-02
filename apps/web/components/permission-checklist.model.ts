/**
 * The checklist permissions are picked from (permission-checklist.tsx),
 * on a role and on a person: the catalogue by group, a box per
 * permission, and a box per group that ticks the whole of it. On a
 * person, what their roles already give is shown ticked and is not
 * theirs to untick here. Tested in permission-checklist.model.test.ts.
 */

export interface ChecklistGroup {
  group: string;
  permissions: { id: string; label: string }[];
}

/** How much of a group is ticked: its box is on, off, or in between. */
export type GroupTick = 'all' | 'some' | 'none';

const ids = (group: ChecklistGroup) => group.permissions.map((permission) => permission.id);

/**
 * Whether a permission shows ticked: picked here, or given by something
 * else (`given`: the person's roles).
 */
export const ticked = (id: string, picked: readonly string[], given: readonly string[]): boolean =>
  picked.includes(id) || given.includes(id);

/** A permission something else gives cannot be unticked here. */
export const locked = (id: string, given: readonly string[]): boolean => given.includes(id);

export function groupTick(
  group: ChecklistGroup,
  picked: readonly string[],
  given: readonly string[] = []
): GroupTick {
  const on = ids(group).filter((id) => ticked(id, picked, given)).length;
  if (on === 0) return 'none';
  return on === group.permissions.length ? 'all' : 'some';
}

/** A group with nothing left to pick: everything in it is given already. */
export const groupLocked = (group: ChecklistGroup, given: readonly string[]): boolean =>
  ids(group).every((id) => locked(id, given));

/** Tick or untick one permission. What is given elsewhere is never picked. */
export function pick(
  picked: readonly string[],
  id: string,
  on: boolean,
  given: readonly string[] = []
): string[] {
  const others = picked.filter((one) => one !== id);
  return on && !locked(id, given) ? [...others, id] : others;
}

/**
 * Press a group's box: a group not wholly ticked gets the rest of it,
 * a group wholly ticked loses what was picked in it.
 */
export function pickGroup(
  picked: readonly string[],
  group: ChecklistGroup,
  given: readonly string[] = []
): string[] {
  const inGroup = ids(group);
  const others = picked.filter((one) => !inGroup.includes(one));
  if (groupTick(group, picked, given) === 'all') return others;
  return [...others, ...inGroup.filter((id) => !locked(id, given))];
}

/** What is held, in a line: each group with how much of it, groups with nothing left out. */
export function summary(groups: readonly ChecklistGroup[], held: readonly string[]): string {
  if (held.includes('*')) return 'Everything';
  const parts = groups.flatMap((group) => {
    const on = ids(group).filter((id) => held.includes(id)).length;
    if (on === 0) return [];
    return [
      on === group.permissions.length
        ? group.group
        : `${group.group} (${on} of ${group.permissions.length})`,
    ];
  });
  return parts.length === 0 ? 'Nothing' : parts.join(', ');
}
