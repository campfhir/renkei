import { grantedScopesOf, scopesFromAccessToken } from './token-claims';

function jwtWithPayload(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fakesignature`;
}

describe('scopesFromAccessToken', () => {
  it('returns null for opaque (non-JWT) tokens', () => {
    expect(scopesFromAccessToken('ZTk0Y2FkOWQtNmFiNy00OWY0')).toBeNull();
  });

  it('returns null for a JWT whose payload is not decodable JSON', () => {
    expect(scopesFromAccessToken('aGVhZGVy.%%%%.c2ln')).toBeNull();
  });

  it('splits a space-separated scope claim', () => {
    const token = jwtWithPayload({
      sub: 'abc',
      scope: 'read:ops-alert:jira-service-management offline_access',
    });
    expect(scopesFromAccessToken(token)).toEqual([
      'read:ops-alert:jira-service-management',
      'offline_access',
    ]);
  });

  it('accepts an array-valued scopes claim', () => {
    const token = jwtWithPayload({ scopes: ['a', 'b'] });
    expect(scopesFromAccessToken(token)).toEqual(['a', 'b']);
  });

  it("decodes Microsoft's scp claim", () => {
    const token = jwtWithPayload({
      aud: 'https://graph.microsoft.com',
      scp: 'Mail.Read User.Read',
    });
    expect(scopesFromAccessToken(token)).toEqual(['Mail.Read', 'User.Read']);
  });

  it('finds a provider-namespaced scope claim', () => {
    const token = jwtWithPayload({ 'https://id.atlassian.com/scopes': ['x:y'] });
    expect(scopesFromAccessToken(token)).toEqual(['x:y']);
  });

  it('returns null when no scope-shaped claim exists', () => {
    const token = jwtWithPayload({ sub: 'abc', aud: 'api.atlassian.com' });
    expect(scopesFromAccessToken(token)).toBeNull();
  });

  it('ignores an empty scope string rather than returning []', () => {
    const token = jwtWithPayload({ scope: '   ' });
    expect(scopesFromAccessToken(token)).toBeNull();
  });

  it('ignores a mixed-type array under a scope key', () => {
    const token = jwtWithPayload({ scopes: ['a', 42] });
    expect(scopesFromAccessToken(token)).toBeNull();
  });
});

describe('grantedScopesOf', () => {
  // What Atlassian's tokens carry now: the scopes as one encoded value.
  const encoded = jwtWithPayload({ scope: 'cwgBEB96WQoGCNABEgEgCg0I-AISCAwAAIgwAQAg' });

  it("records the scopes an Atlassian answer names, not its token's encoded value", () => {
    expect(
      grantedScopesOf('atlassian', encoded, 'read:issue:jira write:issue:jira offline_access')
    ).toEqual(['read:issue:jira', 'write:issue:jira', 'offline_access']);
    expect(grantedScopesOf('atlassian-bitbucket', encoded, 'repository pullrequest')).toEqual([
      'repository',
      'pullrequest',
    ]);
  });

  it("falls back to the token's claims when an Atlassian answer names no scopes", () => {
    const named = jwtWithPayload({ scope: 'read:issue:jira' });
    expect(grantedScopesOf('atlassian-confluence', named, undefined)).toEqual(['read:issue:jira']);
    expect(grantedScopesOf('atlassian-jsm', named, '  ')).toEqual(['read:issue:jira']);
  });

  it("keeps every other provider on its token's claims, whatever its answer says", () => {
    const token = jwtWithPayload({ scp: 'Mail.Read User.Read' });
    expect(
      grantedScopesOf('microsoft', token, 'https://graph.microsoft.com/Mail.Read openid')
    ).toEqual(['Mail.Read', 'User.Read']);
  });
});
