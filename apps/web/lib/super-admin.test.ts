import { SUPER_ADMIN_SECRET_ENV, superAdminOffered, verifySuperAdminSecret } from './super-admin';

const SECRET = 'a-secret-of-thirty-two-characters!!';
const env = { [SUPER_ADMIN_SECRET_ENV]: SECRET };

describe('the super admin secret', () => {
  it('is off with no variable, and with one too short to be a secret', () => {
    expect(superAdminOffered({})).toBe(false);
    expect(superAdminOffered({ [SUPER_ADMIN_SECRET_ENV]: 'short' })).toBe(false);
    expect(verifySuperAdminSecret('short', { [SUPER_ADMIN_SECRET_ENV]: 'short' })).toBe('off');
    expect(verifySuperAdminSecret('', {})).toBe('off');
  });

  it('takes the secret as set, spaces around it aside', () => {
    expect(superAdminOffered(env)).toBe(true);
    expect(verifySuperAdminSecret(SECRET, env)).toBe('ok');
    expect(verifySuperAdminSecret(`  ${SECRET}\n`, env)).toBe('ok');
  });

  it('refuses anything else, nothing included', () => {
    expect(verifySuperAdminSecret(`${SECRET}x`, env)).toBe('mismatch');
    expect(verifySuperAdminSecret('', env)).toBe('mismatch');
    expect(verifySuperAdminSecret(null, env)).toBe('mismatch');
  });
});
