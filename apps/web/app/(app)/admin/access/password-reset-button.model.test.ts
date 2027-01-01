import { init, reducer, resetLinkUrl } from './password-reset-button.model';

describe('Access › Password reset link', () => {
  it('shows the link once it is made, and says when it was copied', () => {
    const made = reducer(reducer(init(), { type: 'sent' }), {
      type: 'made',
      link: 'https://x/r/1',
    });
    expect(made).toEqual({ busy: false, link: 'https://x/r/1', copied: false, error: null });
    expect(reducer(made, { type: 'copied' }).copied).toBe(true);
  });

  it('forgets the link when its dialog is closed', () => {
    const made = reducer(init(), { type: 'made', link: 'https://x/r/1' });
    expect(reducer(made, { type: 'closed' })).toEqual(init());
  });

  it('shows why a refused link was not made', () => {
    const refused = reducer(reducer(init(), { type: 'sent' }), {
      type: 'refused',
      error: 'Needs a recent sign-in.',
    });
    expect(refused).toEqual({
      busy: false,
      link: null,
      copied: false,
      error: 'Needs a recent sign-in.',
    });
  });

  it('has nothing to copy before a link is made', () => {
    expect(reducer(init(), { type: 'copied' })).toEqual(init());
  });

  it('asks at the person’s own address', () => {
    expect(resetLinkUrl('a b@x')).toBe('/api/admin/access/a%20b%40x/password-reset');
  });
});
