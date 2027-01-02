import {
  needsReauthentication,
  reauthenticateHref,
  REAUTHENTICATION_REQUIRED,
} from './reauthenticate';

describe('a change that needs a recent sign-in', () => {
  it('is a 403 carrying the code, and nothing else', () => {
    expect(needsReauthentication(403, { error: 'x', code: REAUTHENTICATION_REQUIRED })).toBe(true);
    expect(needsReauthentication(403, { error: 'Forbidden' })).toBe(false);
    expect(needsReauthentication(401, { code: REAUTHENTICATION_REQUIRED })).toBe(false);
    expect(needsReauthentication(403, null)).toBe(false);
  });

  it('is answered by a fresh sign-in that comes back to the page', () => {
    expect(reauthenticateHref('/admin/roles?tab=1')).toBe(
      '/api/auth/oidc/login?redirect=%2Fadmin%2Froles%3Ftab%3D1&fresh=1'
    );
  });
});
