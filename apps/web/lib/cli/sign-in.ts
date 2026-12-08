/**
 * A machine signing in through the Renkei CLI (docs/cli.md, "Signing in";
 * the rows are migration 221's).
 *
 *   1. `renkei login` makes a key pair and asks for a sign-in
 *      (POST /api/cli/sign-ins): its public key and what the machine is
 *      called. It gets the sign-in's id and a token only it holds, prints
 *      the key's code, and sends the person's browser to the sign-in's
 *      page.
 *   2. The person, signed in there, sees the machine's name and the same
 *      code, and presses Accept. Their browser seals their user key to
 *      the machine's public key; the server makes the machine a session
 *      of the person's and keeps both on the row.
 *   3. The machine, polling with its token, is handed the session and the
 *      sealed key once. It opens the key with the private half that never
 *      left it, and connects the key to its session as a browser does.
 *
 * Nothing is typed from one screen into the other. That makes accepting
 * easy and puts the weight on the page: it must say plainly that
 * accepting signs a machine in as the person, so that a link somebody
 * else sent is not accepted in passing. The code is there to compare.
 *
 * Asking needs no sign-in — there is none yet — so the only limit there
 * can be is on how many sign-ins wait at once, across everybody.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { deviceCodeOf } from '@renkei/crypto';
import type { CliSignInRecord } from '@renkei/db';

export const CLI_SIGN_IN_TTL_MS = 10 * 60_000;
/** Sign-ins that may wait for an answer at once; one more is refused. */
export const CLI_SIGN_INS_OPEN_MAX = 200;
const LABEL_CHARS = 80;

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

export function newPollToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: pollTokenHash(token) };
}

function pollTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function pollTokenMatches(row: CliSignInRecord, token: unknown): boolean {
  if (typeof token !== 'string' || !token) return false;
  const given = Buffer.from(pollTokenHash(token));
  const kept = Buffer.from(row.pollTokenHash);
  return given.byteLength === kept.byteLength && timingSafeEqual(given, kept);
}
