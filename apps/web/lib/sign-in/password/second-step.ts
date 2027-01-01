/**
 * The second step of a password sign-in: something the person has, beside
 * the password they know. An authenticator app, any number of passkeys,
 * and recovery codes for when both are gone. They are the person's, not
 * the login's.
 *
 * The app's secret is sealed to the person it is for; a code is good for
 * one half minute and never twice; a passkey answers a challenge this
 * server handed out, for this site.
 */

import { randomUUID } from 'crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { AAD_PURPOSE, aadFor, decryptBoundValue, encrypt, loadKeyring } from '@renkei/crypto';
import { getDataStore } from '@renkei/db';
import { isRecord, isString } from '@renkei/guards';
import { hashRecoveryCode, looksLikeRecoveryCode, newRecoveryCodes } from './recovery';
import { newTotpSecret, otpauthUri, totpStepOf } from './totp';

const ISSUER = 'Renkei';
const aad = (subject: string) => aadFor(AAD_PURPOSE.totpSecret, subject);

/** The site a passkey is made for and answers to. */
export interface Site {
  /** The page's origin, as the browser reports it. */
  origin: string;
  /** Its host: what a passkey is bound to. */
  host: string;
}

export function siteOf(origin: string): Site {
  return { origin, host: new URL(origin).hostname };
}

/** What a person has set up. */
export interface SecondSteps {
  totp: boolean;
  passkeys: boolean;
}

export async function secondStepsOf(subject: string): Promise<SecondSteps> {
  const store = getDataStore().passwordLogins;
  const [totp, passkeys] = await Promise.all([store.totp(subject), store.passkeys(subject)]);
  return { totp: Boolean(totp?.confirmedAt), passkeys: passkeys.length > 0 };
}

export const hasSecondStep = (steps: SecondSteps): boolean => steps.totp || steps.passkeys;

// ── Authenticator app ──────────────────────────────────────────

function open(sealed: string, subject: string): string | null {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return null;
  const secret = decryptBoundValue(sealed, keyring.val, aad(subject));
  return secret.ok ? secret.val : null;
}

/**
 * Start setting an app up: a new secret, and the address an app opens to
 * take it. Null when the person already has an app, which stays theirs,
 * or when the secret cannot be sealed.
 */
export async function beginTotp(
  subject: string,
  account: string
): Promise<{ secret: string; uri: string } | null> {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyring.ok) return null;
  const secret = newTotpSecret();
  const started = await getDataStore().passwordLogins.startTotp(
    subject,
    encrypt(secret, keyring.val, aad(subject))
  );
  return started ? { secret, uri: otpauthUri(secret, account, ISSUER) } : null;
}

/** The app shows a right first code: from now on it is the person's second step. */
export async function confirmTotp(subject: string, code: string, now: Date): Promise<boolean> {
  const store = getDataStore().passwordLogins;
  const row = await store.totp(subject);
  if (!row || row.confirmedAt) return false;
  const secret = open(row.secret, subject);
  const step = secret === null ? null : totpStepOf(secret, code, now);
  return step !== null && (await store.confirmTotp(subject, step, now));
}

/** Whether `code` is the app's, now, and was not used before. */
export async function checkTotp(subject: string, code: string, now: Date): Promise<boolean> {
  const store = getDataStore().passwordLogins;
  const row = await store.totp(subject);
  if (!row?.confirmedAt) return false;
  const secret = open(row.secret, subject);
  const step = secret === null ? null : totpStepOf(secret, code, now);
  return step !== null && (await store.spendTotpStep(subject, step));
}

// ── Recovery codes ─────────────────────────────────────────────

/** New codes for a person, in place of any they had. Shown once: only hashes are kept. */
export async function issueRecoveryCodes(subject: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await getDataStore().passwordLogins.setRecoveryCodes(subject, codes.map(hashRecoveryCode));
  return codes;
}

export async function checkRecoveryCode(subject: string, code: string, now: Date) {
  if (!looksLikeRecoveryCode(code)) return false;
  return getDataStore().passwordLogins.spendRecoveryCode(subject, hashRecoveryCode(code), now);
}

// ── Passkeys ───────────────────────────────────────────────────

/** The outline of what a browser sends back; the library checks every field of it. */
function answerOf(value: unknown, fields: string[]): value is { id: string } {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.rawId) &&
    value.type === 'public-key' &&
    isRecord(value.clientExtensionResults) &&
    isRecord(value.response) &&
    fields.every((field) => isRecord(value.response) && isString(value.response[field]))
  );
}
const isRegistration = (value: unknown): value is RegistrationResponseJSON =>
  answerOf(value, ['clientDataJSON', 'attestationObject']);
const isAuthentication = (value: unknown): value is AuthenticationResponseJSON =>
  answerOf(value, ['clientDataJSON', 'authenticatorData', 'signature']);

/**
 * What the browser is asked to make a passkey with. Its `challenge` is
 * kept until the answer comes. `onPhone` asks the browser to go straight
 * to its own code for a phone to scan, and make the passkey there.
 */
export async function passkeyRegistrationOptions(
  subject: string,
  who: { name: string; account: string },
  site: Site,
  onPhone = false
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await getDataStore().passwordLogins.passkeys(subject);
  return generateRegistrationOptions({
    rpName: ISSUER,
    rpID: site.host,
    userID: new TextEncoder().encode(subject),
    userName: who.account,
    userDisplayName: who.name,
    attestationType: 'none',
    excludeCredentials: existing.map((passkey) => ({
      id: passkey.credentialId,
      transports: passkey.transports,
    })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    ...(onPhone ? { preferredAuthenticatorType: 'remoteDevice' as const } : {}),
  });
}

/** Keep the passkey the browser made, when it answers the challenge handed out for it. */
export async function addPasskey(
  subject: string,
  response: unknown,
  challenge: string,
  site: Site,
  name: string
): Promise<boolean> {
  if (!isRegistration(response)) return false;
  const verified = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: site.origin,
    expectedRPID: site.host,
    requireUserVerification: false,
  }).catch(() => null);
  if (!verified?.verified) return false;
  const { credential } = verified.registrationInfo;
  await getDataStore().passwordLogins.addPasskey({
    id: randomUUID(),
    subject,
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports ?? [],
    name: name.trim().slice(0, 60) || 'Passkey',
  });
  return true;
}

export async function passkeyAuthenticationOptions(
  subject: string,
  site: Site
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const passkeys = await getDataStore().passwordLogins.passkeys(subject);
  return generateAuthenticationOptions({
    rpID: site.host,
    userVerification: 'preferred',
    allowCredentials: passkeys.map((passkey) => ({
      id: passkey.credentialId,
      transports: passkey.transports,
    })),
  });
}

/** Whether one of the person's passkeys answered the challenge handed out. */
export async function checkPasskey(
  subject: string,
  response: unknown,
  challenge: string,
  site: Site,
  now: Date
): Promise<boolean> {
  if (!isAuthentication(response)) return false;
  const store = getDataStore().passwordLogins;
  const passkey = (await store.passkeys(subject)).find((one) => one.credentialId === response.id);
  if (!passkey) return false;
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: site.origin,
    expectedRPID: site.host,
    requireUserVerification: false,
    credential: {
      id: passkey.credentialId,
      publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
      counter: passkey.counter,
      transports: passkey.transports,
    },
  }).catch(() => null);
  if (!verified?.verified) return false;
  await store.touchPasskey(passkey.credentialId, verified.authenticationInfo.newCounter, now);
  return true;
}
