/**
 * Which person a sign-in is.
 *
 * An account is named by its provider, the issuer that vouched for it and
 * the id that issuer gave it. Nothing here looks at an email: an address
 * is whatever the provider's customer typed, and two providers saying the
 * same address are not saying the same person.
 */

import { randomUUID } from 'crypto';
import { getDataStore, type LoginAccount } from '@renkei/db';
import { ORGANIZATION_PROVIDER } from './providers';

/**
 * The person an organization sign-in is. Somebody the organization's
 * provider vouches for is always a person: the first time, they are the
 * subject the provider names, as they were before logins were kept.
 */
export async function personForOrganizationLogin(
  account: { issuer: string; sub: string; email: string | null },
  now: Date
): Promise<string> {
  const logins = getDataStore().logins;
  const login = await logins.createIfAbsent({
    id: randomUUID(),
    subject: account.sub,
    provider: ORGANIZATION_PROVIDER,
    issuer: account.issuer,
    externalId: account.sub,
    email: account.email,
  });
  await logins.touch(login.id, now, account.email);
  return login.subject;
}

/**
 * The person a sign-in through another provider is, or null: an account
 * nobody was given is nobody, however real it is to its provider.
 */
export async function personForExternalLogin(
  account: LoginAccount,
  email: string | null,
  now: Date
): Promise<string | null> {
  const logins = getDataStore().logins;
  const login = await logins.find(account);
  if (!login) return null;
  await logins.touch(login.id, now, email);
  return login.subject;
}
