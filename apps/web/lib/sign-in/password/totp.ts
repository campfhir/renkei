/**
 * The codes of an authenticator app (RFC 6238): six digits from a shared
 * secret and the time, a new one every thirty seconds. Pure: the time is
 * handed in.
 */

import { createHmac, randomBytes } from 'crypto';

export const TOTP_PERIOD_SECONDS = 30;
const DIGITS = 6;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  let text = '';
  for (let at = 0; at < bits.length; at += 5) {
    text += ALPHABET[parseInt(bits.slice(at, at + 5).padEnd(5, '0'), 2)];
  }
  return text;
}

export function base32Decode(text: string): Buffer {
  let bits = '';
  for (const letter of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const value = ALPHABET.indexOf(letter);
    if (value < 0) return Buffer.alloc(0);
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let at = 0; at + 8 <= bits.length; at += 8) bytes.push(parseInt(bits.slice(at, at + 8), 2));
  return Buffer.from(bytes);
}

/** A new secret, as an authenticator app takes it: 160 bits in base32. */
export const newTotpSecret = (): string => base32Encode(randomBytes(20));

/** The thirty seconds `now` falls in, counted from 1970. */
export const totpStepAt = (now: Date): number =>
  Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS);

/** The code a secret shows during one step. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const value = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(value % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * The step `code` is the secret's code for, or null. A code is taken for
 * the step before and the step after as well: a phone's clock is rarely
 * the server's, and a code is typed in slower than it is read.
 */
export function totpStepOf(secret: string, code: string, now: Date): number | null {
  const typed = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return null;
  const current = totpStepAt(now);
  let found: number | null = null;
  for (const step of [current - 1, current, current + 1]) {
    // No early exit: how long this takes says nothing about which step matched.
    if (totpCode(secret, step) === typed && found === null) found = step;
  }
  return found;
}

/** What an authenticator app opens or scans to take the secret. */
export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
