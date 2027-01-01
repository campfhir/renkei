import { init, reducer, resetOffered, resetUrl } from './reset-second-step-button.model';

describe('Access › Reset second step', () => {
  it('is offered for another person with a password, and nobody else', () => {
    expect(resetOffered('ann', 'admin', true)).toBe(true);
    expect(resetOffered('ann', 'admin', false)).toBe(false);
    expect(resetOffered('admin', 'admin', true)).toBe(false);
  });

  it('asks first, and cancelling changes nothing', () => {
    const asked = reducer(init(), { type: 'asked' });
    expect(asked.asking).toBe(true);
    expect(reducer(asked, { type: 'cancelled' })).toEqual(init());
  });

  it('says it was reset once the server answers', () => {
    const sent = reducer(reducer(init(), { type: 'asked' }), { type: 'sent' });
    expect(sent.busy).toBe(true);
    expect(reducer(sent, { type: 'cancelled' })).toBe(sent);
    expect(reducer(sent, { type: 'reset' })).toEqual({
      asking: false,
      busy: false,
      outcome: { kind: 'ok', text: 'Reset' },
    });
  });

  it('shows why a refused reset did not happen', () => {
    const state = [{ type: 'asked' } as const, { type: 'sent' } as const].reduce(reducer, init());
    expect(reducer(state, { type: 'refused', error: 'Needs a recent sign-in.' }).outcome).toEqual({
      kind: 'error',
      text: 'Needs a recent sign-in.',
    });
  });

  it('sends to the person’s own address', () => {
    expect(resetUrl('a b@x')).toBe('/api/admin/access/a%20b%40x/reset-second-step');
  });
});
