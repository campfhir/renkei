/**
 * invariant: one credential per (instance, person). The authtoken IS the
 * identity ADManager Plus authorizes (via the token's own scope and the
 * technician account it was generated for), so what a person can do is
 * exactly what their own token can.
 *
 * vendor: unlike Mirth's username/password, this is a single bearer token
 * with no session to establish: it travels as the Authorization header on
 * every request.
 *
 * security: parsing fails closed. A malformed stored value means the
 * connection is unusable until the person reconnects, never a guess at
 * what was meant.
 */

import { isRecord } from '@renkei/guards';

export interface AdManagerCredentials {
  authToken: string;
}

export type CredentialError = 'DECRYPTION_ERROR' | 'MALFORMED_CREDENTIALS';

/**
 * security: exposed for the ADManager Plus worker's test-connection
 * endpoint, which receives a person's unsaved credentials over the
 * internal HTTP seam and must re-validate them at the trust boundary
 * rather than assume the caller's parsing.
 */
export function parseAdManagerCredentials(value: unknown): AdManagerCredentials | null {
  if (!isRecord(value)) return null;
  const authToken = typeof value.authToken === 'string' ? value.authToken.trim() : '';
  if (!authToken) return null;
  return { authToken };
}
