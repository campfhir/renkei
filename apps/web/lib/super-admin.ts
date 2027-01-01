/**
 * The super admin: the one way in that needs nothing in the database to
 * be right.
 *
 * Roles are given to people by administrators, so an organization whose
 * last administrator left, or whose identity provider stopped answering,
 * would have nobody able to give one. Whoever runs the deployment can
 * always get in instead: SUPER_ADMIN_SECRET in the app's environment,
 * the same place the database password and the encryption keys live.
 * Presenting it signs in as a fixed person who is an administrator of
 * the Organization area and of nothing else, for an hour.
 *
 * The server never stores or logs the secret; it compares digests in
 * constant time (as lib/setup-secret.ts does). With the variable unset
 * or too short there is no such sign-in at all, and every use is written
 * to the audit trail.
 */

import { sha256Hex } from '@renkei/crypto';
import { digestsMatch } from '@/lib/mcp-token';

export const SUPER_ADMIN_SECRET_ENV = 'SUPER_ADMIN_SECRET';
/** Fewer characters than this and the variable is not a secret. */
export const SUPER_ADMIN_SECRET_MIN_CHARS = 32;
/** Who the super admin signs in as. No identity provider can give this subject: it is no account of theirs. */
export const SUPER_ADMIN_SUBJECT = 'renkei:super-admin';
export const SUPER_ADMIN_SESSION_SECONDS = 60 * 60;

type Env = Readonly<Record<string, string | undefined>>;

function configured(env: Env): string | null {
  const value = env[SUPER_ADMIN_SECRET_ENV]?.trim() ?? '';
  return value.length >= SUPER_ADMIN_SECRET_MIN_CHARS ? value : null;
}

/** Whether this deployment has a super admin sign-in. */
export function superAdminOffered(env: Env = process.env): boolean {
  return configured(env) !== null;
}

export type SuperAdminVerdict = 'ok' | 'off' | 'mismatch';

export function verifySuperAdminSecret(
  presented: string | null | undefined,
  env: Env = process.env
): SuperAdminVerdict {
  const secret = configured(env);
  if (!secret) return 'off';
  const value = presented?.trim() ?? '';
  if (value.length === 0) return 'mismatch';
  return digestsMatch(sha256Hex(secret), sha256Hex(value)) ? 'ok' : 'mismatch';
}
