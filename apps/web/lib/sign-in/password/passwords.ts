/**
 * The hash a password is kept as (what a password must be is rules.ts's).
 *
 * scrypt at the cost OWASP asks for, under a salt of its own, with the
 * cost written into the hash so a later, higher one can be told apart.
 */

import { randomBytes, scrypt, timingSafeEqual } from 'crypto';

const LOG_N = 17;
const R = 8;
const P = 1;
const KEY_BYTES = 32;

function derive(password: string, salt: Buffer, logN: number, r: number, p: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      KEY_BYTES,
      { N: 2 ** logN, r, p, maxmem: 256 * 2 ** logN * r },
      (error, key) => (error ? reject(error) : resolve(key))
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, LOG_N, R, P);
  return ['scrypt', LOG_N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** Whether `password` is the one `hash` was made from. A hash that is not ours matches nothing. */
export async function passwordMatches(password: string, hash: string): Promise<boolean> {
  const [scheme, logN, r, p, salt, key] = hash.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const cost = [Number(logN), Number(r), Number(p)];
  if (!cost.every((n) => Number.isInteger(n) && n > 0) || cost[0] > 20) return false;
  const expected = Buffer.from(key, 'base64url');
  const derived = await derive(password, Buffer.from(salt, 'base64url'), cost[0], cost[1], cost[2]);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}
