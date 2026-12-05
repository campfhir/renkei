import { missingScopesAcross } from './missing-scopes';

const grant = (subject: string, requested: string[], granted: string[] | null) => ({
  subject,
  requestedScopes: requested,
  grantedScopes: granted,
});

describe('permissions asked for and not granted', () => {
  it('is nothing when every token carries what was asked for', () => {
    expect(missingScopesAcross([grant('ann', ['a', 'b'], ['a', 'b', 'c'])])).toBeNull();
    expect(missingScopesAcross([])).toBeNull();
  });

  it('names the scopes once, and counts the people missing any', () => {
    expect(
      missingScopesAcross([
        grant('ann', ['a', 'b', 'c'], ['a']),
        grant('bob', ['a', 'c'], ['a']),
        grant('cy', ['a'], ['a']),
      ])
    ).toEqual({ scopes: ['b', 'c'], people: 2 });
  });

  it('a grant with no recorded granted scopes claims nothing', () => {
    expect(missingScopesAcross([grant('ann', ['a'], null)])).toBeNull();
  });
});
