/**
 * What an access token ACTUALLY carries, decoded from its own claims — the
 * source of truth for granted_scopes. A provider's token response and our
 * pending-flow record both describe intentions; only the minted token
 * describes the credential Atlassian's gateway evaluates.
 *
 * Not so for Atlassian any more: its tokens now carry their scopes as one
 * encoded value, which grantedScopesOf below passes over for the names the
 * token answer gives.
 *
 * Decoding is unverified by design: this is our own outbound credential
 * being described, not untrusted input, and only scope names are extracted —
 * never the token or signature material.
 */
export function scopesFromAccessToken(accessToken: string): string[] | null {
  const parts = accessToken.split('.');
  if (parts.length !== 3) return null; // opaque token (WebEx): unknown, not empty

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

  // The conventional claims first — including Microsoft's `scp`, which the
  // substring scan below would miss — then any provider-prefixed variant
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
 * Whether a provider's token answer, rather than its token, names the scopes
 * granted. Atlassian's access tokens — every Atlassian app, Bitbucket's
 * included — now carry their scopes as one encoded value ("cwgBEB…")
 * instead of their names. Decoded, that read as a single scope no tool gate
 * knows, so every tool that needs a scope stopped registering for whoever's
 * token had been refreshed. The answer's `scope` (Bitbucket's `scopes`)
 * still names them.
 */
export function answerNamesScopes(provider: string): boolean {
  return provider.startsWith('atlassian');
}

/** A token answer's space-separated scope list; null when it names none. */
export function scopesFromAnswer(scope: unknown): string[] | null {
  if (typeof scope !== 'string') return null;
  const scopes = scope.split(/\s+/).filter(Boolean);
  return scopes.length > 0 ? scopes : null;
}

/**
 * What a grant records as granted: the token answer's list where the
 * provider's tokens no longer name their scopes and the answer does, else
 * the token's own claims.
 */
export function grantedScopesOf(
  provider: string,
  accessToken: string,
  answered: unknown
): string[] | null {
  const named = answerNamesScopes(provider) ? scopesFromAnswer(answered) : null;
  return named ?? scopesFromAccessToken(accessToken);
}
