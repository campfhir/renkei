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
 * Who the picker leaves out: the people an administrator already gave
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

/** What adding or removing one person sends. */
export function memberRequest(
  roleId: string,
  subject: string,
  held: boolean
): { url: string; body: { subject: string; held: boolean } } {
  return { url: `/api/admin/roles/${roleId}/people`, body: { subject, held } };
}
