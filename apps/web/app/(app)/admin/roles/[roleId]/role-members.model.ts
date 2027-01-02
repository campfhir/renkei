/**
 * Who holds a role, on its page (role-members.tsx): who can be added,
 * whose role can be taken back, and what each sends. Tested in
 * role-members.model.test.ts; what the server accepts is
 * app/api/admin/roles/route.db.test.ts's.
 */

/** Someone who holds the role. */
export interface Member {
  subject: string;
  name: string;
  email: string | null;
}

/**
 * Who the Add people dialog leaves out: the people who hold the role,
 * and the administrator looking, whose roles another gives.
 */
export function notAddable(members: readonly Member[], me: string): string[] {
  return [...members.map((member) => member.subject), me];
}

/** A role can be taken back from anyone but oneself. */
export function canRemove(member: Member, me: string): boolean {
  return member.subject !== me;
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

/** What adding several people, or removing one, sends. */
export function membersRequest(
  roleId: string,
  subjects: readonly string[],
  held: boolean
): { url: string; body: { subjects: string[]; held: boolean } } {
  return { url: `/api/admin/roles/${roleId}/people`, body: { subjects: [...subjects], held } };
}
