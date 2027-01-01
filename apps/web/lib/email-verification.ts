/**
 * A person's email, proven theirs. It is the person's, not any login's:
 * a password has a username, a provider has an account, and neither says
 * where the person is reached. Until the address is proven the person
 * holds no permissions (`permissionsNow`, lib/roles.ts) and reaches only
 * their preferences.
 *
 * An address is proven in one of three ways: a code mailed to it is
 * typed back; an administrator says so (Organization › Access); or the
 * person signs in through the organization's own provider, whose
 * directory vouches for it. An address one person has proven is nobody
 * else's to prove.
 *
 * What carries the code is whatever implements `EmailCodeDelivery`: the
 * organization's message service (lib/message-service) where it has one,
 * or another given to `useEmailCodeDelivery`. With neither, no code can
 * be sent, and an administrator's word is the way.
 */

import { createHash, randomInt, timingSafeEqual } from 'crypto';
import { getDataStore } from '@renkei/db';
import { configuredMessageService } from '@/lib/message-service/client';
import { emailCodesBy } from '@/lib/message-service/mail';
import { refreshSessions } from '@/lib/roles';

export interface EmailCodeToDeliver {
  email: string;
  /** Six digits, good for `expiresAt`. Treat it as a secret. */
  code: string;
  /** Who asked, as a person reads them. */
  name: string;
  expiresAt: Date;
}

export interface EmailCodeDelivery {
  /** What a log line calls it. */
  readonly name: string;
  /** Never throws: false when nothing was sent. */
  deliver(code: EmailCodeToDeliver): Promise<boolean>;
}

/** undefined: the deployment's own. null: none, whatever the deployment has. */
let chosen: EmailCodeDelivery | null | undefined;

export async function emailCodeDelivery(): Promise<EmailCodeDelivery | null> {
  if (chosen !== undefined) return chosen;
  const service = await configuredMessageService();
  return service ? emailCodesBy(service) : null;
}

export function useEmailCodeDelivery(delivery: EmailCodeDelivery | null | undefined): void {
  chosen = delivery;
}

export const CODE_MINUTES = 15;
export const CODE_TRIES = 5;
/** A new code is not mailed sooner than this after the last. */
export const RESEND_SECONDS = 60;

const LOOKS_LIKE_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const looksLikeEmail = (email: string): boolean =>
  email.length <= 254 && LOOKS_LIKE_ADDRESS.test(email);

/** The hash kept of a code: bound to whose it is and the address it proves. */
const hashCode = (subject: string, email: string, code: string): string =>
  createHash('sha256').update(`${subject}\n${email.toLowerCase()}\n${code}`).digest('hex');

const sameHash = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface EmailStatus {
  email: string;
  verified: boolean;
  /** Whether a code can be mailed: false until a delivery is registered. */
  canSend: boolean;
}

export async function emailStatus(subject: string): Promise<EmailStatus> {
  const identities = getDataStore().identities;
  const [identity, verifiedAt] = await Promise.all([
    identities.get(subject),
    identities.emailVerifiedAt(subject),
  ]);
  return {
    email: identity?.email ?? '',
    verified: verifiedAt !== null,
    canSend: (await emailCodeDelivery()) !== null,
  };
}

/** Whether somebody else has proven this address is theirs. */
async function someoneElses(subject: string, email: string): Promise<boolean> {
  const holder = await getDataStore().identities.verifiedEmailHolder(email);
  return holder !== null && holder !== subject;
}

export type CodeSent = 'sent' | 'invalid' | 'taken' | 'wait' | 'unavailable';

/** Mail a code to an address the person says is theirs. */
export async function sendEmailCode(
  subject: string,
  address: string,
  now: Date
): Promise<CodeSent> {
  const store = getDataStore();
  const email = address.trim();
  if (!looksLikeEmail(email)) return 'invalid';
  if (await someoneElses(subject, email)) return 'taken';
  const delivery = await emailCodeDelivery();
  if (!delivery) return 'unavailable';
  const waiting = await store.passwordLogins.emailCheck(subject);
  if (waiting && now.getTime() - waiting.createdAt.getTime() < RESEND_SECONDS * 1000) return 'wait';

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now.getTime() + CODE_MINUTES * 60_000);
  await store.passwordLogins.startEmailCheck({
    subject,
    email,
    codeHash: hashCode(subject, email, code),
    at: now,
    expiresAt,
  });
  const identity = await store.identities.get(subject);
  const delivered = await delivery.deliver({
    email,
    code,
    name: identity?.displayName ?? email,
    expiresAt,
  });
  if (delivered) return 'sent';
  await store.passwordLogins.endEmailCheck(subject);
  return 'unavailable';
}

export type CodeChecked = 'verified' | 'wrong' | 'over' | 'taken';

/**
 * The code typed back. Right, the address is the person's and proven,
 * and their sessions hold what their roles give. The fifth wrong code
 * ends the check: a new code is asked for.
 */
export async function confirmEmailCode(
  subject: string,
  code: string,
  now: Date
): Promise<CodeChecked> {
  const store = getDataStore();
  const check = await store.passwordLogins.emailCheck(subject);
  if (!check || check.expiresAt <= now) {
    if (check) await store.passwordLogins.endEmailCheck(subject);
    return 'over';
  }
  if (!sameHash(check.codeHash, hashCode(subject, check.email, code.replace(/\s/g, '')))) {
    const failed = await store.passwordLogins.noteEmailCheckFailure(subject);
    if (failed < CODE_TRIES) return 'wrong';
    await store.passwordLogins.endEmailCheck(subject);
    return 'over';
  }
  await store.passwordLogins.endEmailCheck(subject);
  return (await prove(subject, check.email, now)) ? 'verified' : 'taken';
}

/** Record the address as proven, unless it is somebody else's; their sessions follow. */
async function prove(subject: string, email: string, now: Date): Promise<boolean> {
  if (await someoneElses(subject, email)) return false;
  if (!(await getDataStore().identities.setEmailVerified(subject, email, now))) return false;
  await refreshSessions([subject]);
  return true;
}

export type Vouched = 'verified' | 'already' | 'taken' | 'missing';

/** An administrator says the address a person has is theirs. */
export async function vouchForEmail(subject: string, now: Date): Promise<Vouched> {
  const identities = getDataStore().identities;
  const identity = await identities.get(subject);
  if (!identity || !looksLikeEmail(identity.email)) return 'missing';
  if (await identities.emailVerifiedAt(subject)) return 'already';
  return (await prove(subject, identity.email, now)) ? 'verified' : 'taken';
}
