/**
 * Recovery codes: the way back in for someone who lost both their
 * authenticator app and their passkeys. Ten of them, each good once,
 * shown when they are made and kept only as hashes. A code is fifty
 * random bits, so a plain hash is enough to keep it.
 */

import { createHash, randomInt } from 'crypto';

export const RECOVERY_CODE_COUNT = 10;
/** No 0/o, 1/l/i: a code is read off paper. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

function newCode(): string {
  let code = '';
  for (let at = 0; at < 10; at += 1) code += LETTERS[randomInt(LETTERS.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

export const newRecoveryCodes = (): string[] =>
  Array.from({ length: RECOVERY_CODE_COUNT }, newCode);

/** A code as it is hashed: however it was typed, with or without its dash. */
const normal = (code: string): string => code.toLowerCase().replace(/[^a-z0-9]/g, '');

export const looksLikeRecoveryCode = (code: string): boolean => normal(code).length === 10;

export const hashRecoveryCode = (code: string): string =>
  createHash('sha256').update(normal(code)).digest('hex');
