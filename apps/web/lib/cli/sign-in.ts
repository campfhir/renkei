/**
 * A machine signing in through the Renkei CLI (docs/cli.md, "Signing in";
 * the rows are migration 221's).
 *
 *   1. `renkei login` makes a key pair, opens a loopback port, and asks
 *      for a sign-in (POST /api/cli/sign-ins): its public key, what the
 *      machine is called, and the port. It gets the sign-in's id and a
 *      token only it holds, prints the key's code, and sends the person's
 *      browser to the sign-in's page.
 *   2. The person, signed in there, sees the machine's name and the same
 *      code, and presses Accept. Their browser seals their user key to
 *      the machine's public key; the server makes the machine a session
 *      of the person's, keeps both on the row, and answers a one-time
 *      grant inside the address of the machine's loopback port.
 *   3. The page sends the browser there. The machine, now holding the
 *      grant, claims the session and the sealed key with it and its
 *      token, once. It opens the key with the private half that never
 *      left it, and connects the key to its session as a browser does.
 *
 * Nothing is typed from one screen into the other, and nothing is
 * polled. What proves the machine is the grant: it travels only to
 * 127.0.0.1 of the computer the accepting browser runs on, so a person
 * who accepts a sign-in somebody else started hands that somebody
 * nothing — their machine never sees the grant, and the token alone
 * claims nothing. The address the browser is sent to is built here from
 * the port, never taken whole from the machine: it is always loopback.
 *
 * A machine the browser cannot reach — a remote one, `renkei login
 * --code` — asks with no port. Accepting it answers a short code instead
 * of an address; the page shows it, the person types it into the
 * terminal, and the machine claims with it as it would with the grant.
 * A code is short enough to guess at, so wrong ones are counted and the
 * fifth closes the sign-in. The page tells the person to type it only
 * into the terminal they started: read out to somebody else, it signs
 * that somebody in.
 *
 * Asking needs no sign-in — there is none yet — so the only limit there
 * can be is on how many sign-ins wait at once, across everybody.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { deviceCodeFromDigest, deviceCodeOf, normalizeDeviceCode } from '@renkei/crypto';
import type { CliSignInRecord } from '@renkei/db';

export const CLI_SIGN_IN_TTL_MS = 10 * 60_000;
/** Sign-ins that may wait for an answer at once; one more is refused. */
export const CLI_SIGN_INS_OPEN_MAX = 200;
const LABEL_CHARS = 80;
/** Wrong grants a sign-in survives; the next one closes it. */
export const CLI_CLAIM_ATTEMPTS_MAX = 5;

export type CliSignInState = 'waiting' | 'accepted' | 'denied' | 'expired';

export function cliSignInState(row: CliSignInRecord, now: Date): CliSignInState {
  if (row.deniedAt) return 'denied';
  if (row.subject) return 'accepted';
  return row.expiresAt.getTime() > now.getTime() ? 'waiting' : 'expired';
}

/** What a machine calls itself, as it is shown to the person: one short line of plain text. */
export function machineLabel(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is taken out
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return clean.slice(0, LABEL_CHARS) || 'a machine with no name';
}

/** The public key of a sign-in request, or null when it is not 32 bytes of base64. */
export function machinePublicKey(value: unknown): Buffer | null {
  if (typeof value !== 'string') return null;
  const raw = Buffer.from(value, 'base64');
  return raw.byteLength === 32 ? raw : null;
}

/** The code a machine's key is shown by, on its terminal and on the page. */
export function machineCode(publicKey: string): string {
  return deviceCodeOf(new Uint8Array(Buffer.from(publicKey, 'base64')));
}

/**
 * The loopback port a machine listens on; null for a machine that names
 * none and will be typed a code; 'bad' for anything else.
 */
export function machineCallbackPort(value: unknown): number | null | 'bad' {
  if (value === undefined || value === null) return null;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535
    ? value
    : 'bad';
}

/**
 * The grant of an accepted sign-in: what the machine must show to claim
 * it, and its hash. Long and carried by the browser for a machine with a
 * loopback port; a code a person can type for one without.
 */
export function newGrant(row: Pick<CliSignInRecord, 'callbackPort'>): {
  secret: string;
  hash: string;
} {
  if (row.callbackPort !== null) return newSecret();
  const secret = deviceCodeFromDigest(new Uint8Array(randomBytes(32)));
  return { secret, hash: hashOf(secret) };
}

/** Whether what the machine showed is the sign-in's grant; a typed code forgives case, spaces and dashes. */
export function grantMatches(
  row: Pick<CliSignInRecord, 'callbackPort' | 'grantHash'>,
  shown: unknown
): boolean {
  if (row.callbackPort !== null) return secretMatches(row.grantHash, shown);
  return secretMatches(
    row.grantHash,
    typeof shown === 'string' ? normalizeDeviceCode(shown) : null
  );
}

/** A secret handed out once, and the hash of it that is kept. */
export function newSecret(): { secret: string; hash: string } {
  const secret = randomBytes(32).toString('base64url');
  return { secret, hash: hashOf(secret) };
}

function hashOf(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** Whether what was shown is the secret a hash was kept of. */
export function secretMatches(hash: string | null, shown: unknown): boolean {
  if (!hash || typeof shown !== 'string' || !shown) return false;
  const given = Buffer.from(hashOf(shown));
  const kept = Buffer.from(hash);
  return given.byteLength === kept.byteLength && timingSafeEqual(given, kept);
}

/**
 * Where the accepting browser is sent: the asking machine's loopback
 * port, with the sign-in's id and, when accepted, the grant.
 */
export function machineCallbackUrl(
  row: Pick<CliSignInRecord, 'id' | 'callbackPort'>,
  outcome: { accepted: string } | 'denied'
): string | null {
  if (row.callbackPort === null) return null;
  const url = new URL(
    `http://127.0.0.1:${row.callbackPort}/${outcome === 'denied' ? 'denied' : 'accepted'}`
  );
  url.searchParams.set('id', row.id);
  if (outcome !== 'denied') url.searchParams.set('grant', outcome.accepted);
  return url.toString();
}
