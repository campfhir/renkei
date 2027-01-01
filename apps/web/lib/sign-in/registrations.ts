/**
 * The organization's registrations with the providers it offers beside
 * its own (sign_in_providers): a client id and a client secret each, the
 * secret sealed to the provider it is for so one cannot stand in for
 * another.
 */

import { AAD_PURPOSE, aadFor, decryptBoundValue, encrypt, loadKeyring } from '@renkei/crypto';
import { err, ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { getDataStore } from '@renkei/db';
import {
  callbackPath,
  EXTERNAL_PROVIDERS,
  PASSWORD_PROVIDER,
  PROVIDER_LABELS,
  type ExternalProvider,
} from './providers';

export interface SignInRegistration {
  provider: ExternalProvider;
  clientId: string;
  clientSecret: string;
  enabled: boolean;
}

/** A registration as the settings page shows it: never the secret. */
export interface SignInRegistrationSummary {
  provider: ExternalProvider;
  clientId: string;
  enabled: boolean;
}

type ReadError = 'DB_ERROR' | 'INVALID_ENCRYPTION_KEY' | 'DECRYPTION_ERROR';

const aad = (provider: ExternalProvider) => aadFor(AAD_PURPOSE.signInProviderSecret, provider);

/** A provider's registration with its secret opened, or null when it has none. */
export async function getSignInRegistration(
  provider: ExternalProvider
): Promise<Result<SignInRegistration | null, ReadError>> {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return err('INVALID_ENCRYPTION_KEY' as const);

  const row = await wrapAsync(
    () => getDataStore().signInProviders.get(provider),
    'DB_ERROR' as const
  );
  if (!row.ok) return row;
  if (!row.val) return ok(null);

  const secret = decryptBoundValue(row.val.clientSecret, keyring.val, aad(provider));
  if (!secret.ok) return err('DECRYPTION_ERROR' as const);
  return ok({
    provider,
    clientId: row.val.clientId,
    clientSecret: secret.val,
    enabled: row.val.enabled,
  });
}

/** Every registration, in the order the providers are offered. */
export async function listSignInRegistrations(): Promise<
  Result<SignInRegistrationSummary[], 'DB_ERROR'>
> {
  const rows = await wrapAsync(() => getDataStore().signInProviders.list(), 'DB_ERROR' as const);
  if (!rows.ok) return rows;
  const summaries: SignInRegistrationSummary[] = [];
  for (const provider of EXTERNAL_PROVIDERS) {
    const row = rows.val.find((entry) => entry.provider === provider);
    if (row) summaries.push({ provider, clientId: row.clientId, enabled: row.enabled });
  }
  return ok(summaries);
}

/** The providers a person may pick on the sign-in page. */
export async function offeredSignInProviders(): Promise<Result<ExternalProvider[], 'DB_ERROR'>> {
  const registrations = await listSignInRegistrations();
  if (!registrations.ok) return registrations;
  return ok(registrations.val.filter((row) => row.enabled).map((row) => row.provider));
}

/**
 * Register a provider or change its registration. A secret left out keeps
 * the stored one; false when there is none to keep.
 */
export async function saveSignInRegistration(
  registration: Omit<SignInRegistration, 'clientSecret'> & { clientSecret?: string },
  now: Date
): Promise<Result<boolean, 'DB_ERROR' | 'INVALID_ENCRYPTION_KEY'>> {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return err('INVALID_ENCRYPTION_KEY' as const);
  const sealed =
    registration.clientSecret === undefined
      ? undefined
      : encrypt(registration.clientSecret, keyring.val, aad(registration.provider));
  return wrapAsync(
    () =>
      getDataStore().signInProviders.save({
        provider: registration.provider,
        clientId: registration.clientId,
        clientSecret: sealed,
        enabled: registration.enabled,
        at: now,
      }),
    'DB_ERROR' as const
  );
}

export async function removeSignInRegistration(
  provider: ExternalProvider
): Promise<Result<boolean, 'DB_ERROR'>> {
  return wrapAsync(() => getDataStore().signInProviders.remove(provider), 'DB_ERROR' as const);
}

/** A provider as the settings page lists it, registered or not. */
export interface ListedSignInProvider {
  provider: ExternalProvider;
  label: string;
  /** The address the organization registers with the provider. */
  callbackUrl: string;
  registered: boolean;
  clientId: string;
  enabled: boolean;
}

/** Every provider the app knows, each with the organization's registration when it has one. */
export async function listedSignInProviders(
  origin: string
): Promise<Result<ListedSignInProvider[], 'DB_ERROR'>> {
  const registrations = await listSignInRegistrations();
  if (!registrations.ok) return registrations;
  return ok(
    EXTERNAL_PROVIDERS.map((provider) => {
      const row = registrations.val.find((entry) => entry.provider === provider);
      return {
        provider,
        label: PROVIDER_LABELS[provider],
        callbackUrl: `${origin}${callbackPath(provider)}`,
        registered: Boolean(row),
        clientId: row?.clientId ?? '',
        enabled: row?.enabled ?? false,
      };
    })
  );
}

/**
 * Whether people may sign in with a password Renkei keeps. It is a
 * provider like the others, with a switch and nothing to register.
 */
export async function passwordSignInOffered(): Promise<boolean> {
  const row = await wrapAsync(
    () => getDataStore().signInProviders.get(PASSWORD_PROVIDER),
    'DB_ERROR' as const
  );
  return row.ok && Boolean(row.val?.enabled);
}

export async function setPasswordSignIn(
  enabled: boolean,
  now: Date
): Promise<Result<boolean, 'DB_ERROR'>> {
  return wrapAsync(
    () =>
      getDataStore().signInProviders.save({
        provider: PASSWORD_PROVIDER,
        clientId: '',
        clientSecret: '',
        enabled,
        at: now,
      }),
    'DB_ERROR' as const
  );
}
