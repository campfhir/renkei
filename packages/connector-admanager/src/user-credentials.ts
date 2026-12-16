/**
 * security: a person's credential is sealed under THEIR key (`uenc1:`
 * through @renkei/user-keys, docs/user-encryption-keys-design.md) and
 * under nothing else. It belongs to the one person who connected, is never
 * shared, and is never under a deployment-wide key. The credential's shape
 * lives in credentials.ts.
 */

import { openForSubject, sealForSubject, type SealError } from '@renkei/user-keys';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  parseAdManagerCredentials,
  type AdManagerCredentials,
  type CredentialError,
} from './credentials';

export type SealCredentialsError = SealError;

export async function sealCredentialsForSubject(
  subject: string,
  credentials: AdManagerCredentials
): Promise<Result<string, SealCredentialsError>> {
  return sealForSubject(subject, JSON.stringify(credentials));
}

/**
 * security: fails closed on anything but a `uenc1:` envelope under their
 * key, including an owner whose own key is locked, which to a caller is
 * simply "not usable right now".
 */
export async function openCredentialsForSubject(
  subject: string,
  stored: string
): Promise<Result<AdManagerCredentials, CredentialError>> {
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
  const credentials = parseAdManagerCredentials(parsed);
  if (!credentials) return err('MALFORMED_CREDENTIALS' as const);
  return ok(credentials);
}
