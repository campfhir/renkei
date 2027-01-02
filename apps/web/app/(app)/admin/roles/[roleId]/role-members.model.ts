/**
 * Who holds a role, on its page (role-members.tsx): who can be added,
 * whose role can be taken back, and what each sends. Tested in
 * role-members.model.test.ts; what the server accepts is
 * app/api/admin/roles/route.db.test.ts's.
 */

/** Someone who holds the role, and where it came from. */
export interface Member {
  subject: string;
  name: string;
  email: string | null;
  /** An administrator gave it. */
  given: boolean;
  /** The organization's identity provider gives it at sign-in. */
  fromProvider: boolean;
}

/**
 * Who the Add people dialog leaves out: the people an administrator already gave
 * the role, and the administrator looking, whose roles another gives.
 * Someone the provider gives it to can be given it as well, so it stays
 * theirs when the provider stops.
 */
export function notAddable(members: readonly Member[], me: string): string[] {
  return [...members.filter((member) => member.given).map((member) => member.subject), me];
}

/** A role an administrator gave can be taken back, but never one's own. */
export function canRemove(member: Member, me: string): boolean {
  return member.given && member.subject !== me;
}

/** Add is for somebody chosen, while nothing is out. */
export function canAdd(chosen: readonly string[], busy: boolean): boolean {
  return chosen.length > 0 && !busy;
}

/** What Add says: how many it adds, once somebody is chosen. */
export function addLabel(chosen: readonly string[]): string {
  if (chosen.length === 0) return 'Add';
  return chosen.length === 1 ? 'Add 1 person' : `Add ${chosen.length} people`;
}

/** What the toast says when some of the people named were no longer here; null when all were. */
export function skippedNotice(
  skipped: readonly string[],
  names: (subject: string) => string
): string | null {
  if (skipped.length === 0) return null;
  if (skipped.length === 1) return `${names(skipped[0])} is no longer here and was skipped.`;
  return `${skipped.length} people are no longer here and were skipped.`;
}

/** What adding several people, or removing one, sends. */
export function membersRequest(
  roleId: string,
  subjects: readonly string[],
  held: boolean
): { url: string; body: { subjects: string[]; held: boolean } } {
  return { url: `/api/admin/roles/${roleId}/people`, body: { subjects: [...subjects], held } };
}
