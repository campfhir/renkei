import { hashPassword, passwordMatches } from './passwords';
import { passwordProblem } from './rules';
import { hashRecoveryCode, looksLikeRecoveryCode, newRecoveryCodes } from './recovery';
import {
  base32Decode,
  base32Encode,
  newTotpSecret,
  otpauthUri,
  totpCode,
  totpStepAt,
  totpStepOf,
} from './totp';

describe('a password', () => {
  it('needs twelve characters, and may not be the address it is typed with', () => {
    expect(passwordProblem('short', 'ann@partner.test')).toBe('Use at least 12 characters.');
    expect(passwordProblem('x'.repeat(201), 'ann@partner.test')).toBe(
      'Use at most 200 characters.'
    );
    expect(passwordProblem('Ann@Partner.test', 'ann@partner.test')).toBe(
      'Do not use your email address.'
    );
    expect(passwordProblem('correct horse battery', 'ann@partner.test')).toBeNull();
  });

  it('is kept as a hash only it matches', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^scrypt\$17\$8\$1\$/);
    expect(hash).not.toContain('correct');
    expect(await passwordMatches('correct horse battery', hash)).toBe(true);
    expect(await passwordMatches('correct horse batterz', hash)).toBe(false);
    expect(await hashPassword('correct horse battery')).not.toBe(hash);
  });

  it('matches nothing that is not one of our hashes', async () => {
    expect(await passwordMatches('anything', '')).toBe(false);
    expect(await passwordMatches('anything', 'plain$text')).toBe(false);
    expect(await passwordMatches('anything', 'scrypt$99$8$1$c2FsdA$a2V5')).toBe(false);
  });
});

describe('an authenticator app’s codes', () => {
  // RFC 6238, appendix B: the secret is the ASCII of "12345678901234567890".
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const at = (seconds: number) => new Date(seconds * 1000);

  it('are the ones the standard says', () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totpCode(secret, totpStepAt(at(59)))).toBe('287082');
    expect(totpCode(secret, totpStepAt(at(1111111109)))).toBe('081804');
    expect(totpCode(secret, totpStepAt(at(2000000000)))).toBe('279037');
  });

  it('are taken for this half minute, the one before and the one after, and no other', () => {
    const step = totpStepAt(at(1111111109));
    const now = at(1111111109);
    expect(totpStepOf(secret, totpCode(secret, step), now)).toBe(step);
    expect(totpStepOf(secret, totpCode(secret, step - 1), now)).toBe(step - 1);
    expect(totpStepOf(secret, totpCode(secret, step + 1), now)).toBe(step + 1);
    expect(totpStepOf(secret, totpCode(secret, step - 2), now)).toBeNull();
    expect(totpStepOf(secret, totpCode(secret, step + 2), now)).toBeNull();
  });

  it('are six digits, however they are spaced', () => {
    const now = at(59);
    expect(totpStepOf(secret, '287 082', now)).toBe(1);
    expect(totpStepOf(secret, '28708', now)).toBeNull();
    expect(totpStepOf(secret, 'abcdef', now)).toBeNull();
  });

  it('come from a secret an app can take', () => {
    const made = newTotpSecret();
    expect(made).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(made))).toBe(made);
    expect(otpauthUri('ABCD', 'ann@partner.test', 'Renkei')).toBe(
      'otpauth://totp/Renkei:ann%40partner.test?secret=ABCD&issuer=Renkei&algorithm=SHA1&digits=6&period=30'
    );
  });
});

describe('recovery codes', () => {
  it('are ten, each its own, in two halves', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
  });

  it('hash the same however they were typed', () => {
    expect(hashRecoveryCode('abcde-fghjk')).toBe(hashRecoveryCode(' ABCDE FGHJK '));
    expect(hashRecoveryCode('abcde-fghjk')).not.toBe(hashRecoveryCode('abcde-fghjm'));
    expect(looksLikeRecoveryCode('abcdefghjk')).toBe(true);
    expect(looksLikeRecoveryCode('123456')).toBe(false);
  });
});
