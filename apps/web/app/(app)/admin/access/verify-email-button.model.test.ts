import { init, reducer, showsUnverified, verifyUrl } from './verify-email-button.model';

describe('marking a person’s email verified', () => {
  it('shows them as unverified until the press is answered', () => {
    const sent = reducer(init(), { type: 'sent' });
    expect(showsUnverified(init())).toBe(true);
    expect(sent).toEqual({ busy: true, done: false, error: null });
    expect(showsUnverified(reducer(sent, { type: 'verified' }))).toBe(false);
  });

  it('a refusal leaves them unverified and says why, until the next press', () => {
    const refused = reducer(reducer(init(), { type: 'sent' }), {
      type: 'refused',
      error: 'Someone else has verified that address.',
    });
    expect(refused).toEqual({
      busy: false,
      done: false,
      error: 'Someone else has verified that address.',
    });
    expect(reducer(refused, { type: 'sent' }).error).toBeNull();
  });

  it('asks the person’s own route, whatever their subject holds', () => {
    expect(verifyUrl('a/b@c')).toBe('/api/admin/access/a%2Fb%40c/verify-email');
  });
});
