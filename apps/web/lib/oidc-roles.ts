/**
 * invariant: roles are stored as a comma-separated string in the cookie but
 * used as a Set in code.
 */

export function parseRolesFromCookie(rolesStr: string | undefined): Set<string> {
  if (!rolesStr) return new Set();
  return new Set(
    rolesStr
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r.length > 0)
  );
}

export function hasAnyRole(userRoles: Set<string>, requiredRoles: string[]): boolean {
  return requiredRoles.some((role) => userRoles.has(role));
}

/** invariant: the primary role is for display purposes. */
export function getPrimaryRole(userRoles: Set<string>): string | null {
  return userRoles.size > 0 ? Array.from(userRoles)[0] : null;
}
