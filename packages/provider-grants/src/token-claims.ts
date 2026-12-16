/**
 * why: the minted token's own claims are the source of truth for
 * granted_scopes. A provider's token response and our pending-flow record both
 * describe intentions; only the token describes the credential Atlassian's
 * gateway evaluates.
 *
 * security: decoding is unverified by design. This is our own outbound
 * credential being described, not untrusted input, and only scope names are
 * extracted, never the token or signature material.
 */
export function scopesFromAccessToken(accessToken: string): string[] | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3) return null; // invariant: an opaque token (WebEx) is unknown, not empty

  let payload: Record<string, unknown>;
  try {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }

  // why: the conventional claims first, including Microsoft's `scp`, which the
  // substring scan below would miss, then any provider-prefixed variant
  // (Atlassian has used namespaced claim URIs before).
  const candidates = [
    payload.scope,
    payload.scopes,
    payload.scp,
    ...Object.entries(payload)
      .filter(([key]) => key.toLowerCase().includes('scope'))
      .map(([, value]) => value),
  ];

  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim().split(/\s+/);
    if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
      return value;
    }
  }
  return null;
}

/**
 * vendor: Atlassian's tokens, every Atlassian app's and Bitbucket's included,
 * now carry their scopes as one encoded value ("cwgBEB…"). That read as a
 * single scope no tool gate knows, and every tool that needs a scope stopped
 * registering. Their grants record no granted scopes (null, unknown), so the
 * gates go by what the person asked for, and a scope Atlassian did not grant
 * shows as the tool's own error.
 */
export function tokenNamesScopes(provider: string): boolean {
  return !provider.startsWith('atlassian');
}
