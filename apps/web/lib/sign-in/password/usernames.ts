/**
 * Whether a username is free. It is one login's, whatever its case, and
 * it may not be an address somebody else has proven is theirs: a person
 * is not signed in under another person's email.
 */

import { getDataStore } from '@renkei/db';
import { normalUsername } from './rules';

export const USERNAME_TAKEN = 'That username is taken.';

export async function usernameTaken(username: string, subject: string | null): Promise<boolean> {
  const store = getDataStore();
  const name = normalUsername(username);
  if (await store.passwordLogins.credentialByUsername(name)) return true;
  const holder = await store.identities.verifiedEmailHolder(name);
  return holder !== null && holder !== subject;
}
