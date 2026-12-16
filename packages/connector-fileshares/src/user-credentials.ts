/**
 * security: a person's file share credential is sealed under their own key
 * (`uenc1:` through @renkei/user-keys, docs/user-encryption-keys-design.md)
 * and under nothing else. It belongs to the one person who connected, is
 * never shared, and is never under a deployment-wide key.
 */

import { openForSubject, sealForSubject, type SealError } from '@renkei/user-keys';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { parseShareCredentials, type ShareCredentials, type CredentialError } from './credentials';

export type SealCredentialsError = SealError;

export async function sealCredentialsForSubject(
  subject: string,
  credentials: ShareCredentials
): Promise<Result<string, SealCredentialsError>> {
  return sealForSubject(subject, JSON.stringify(credentials));
}

/**
 * security: fails closed on anything but a `uenc1:` envelope under the
 * owner's key. That includes an owner whose own key is locked, which to a
 * caller is simply "not usable right now".
 */
export async function openCredentialsForSubject(
  subject: string,
  stored: string
): Promise<Result<ShareCredentials, CredentialError>> {
  const opened = await openForSubject(subject, stored);
  if (!opened.ok) {
    return err('DECRYPTION_ERROR' as const, {
      message: opened.err.message ? `${opened.err.type}: ${opened.err.message}` : opened.err.type,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(opened.val);
  } catch {
    return err('MALFORMED_CREDENTIALS' as const);
  }
  const credentials = parseShareCredentials(parsed);
  if (!credentials) return err('MALFORMED_CREDENTIALS' as const);
  return ok(credentials);
}
