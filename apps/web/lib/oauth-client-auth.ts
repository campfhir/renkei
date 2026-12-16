/**
 * why: both token routes previously read `client_id` and `client_secret` only
 * from the request body, while dynamic client registration handed every client
 * `token_endpoint_auth_method: "client_secret_basic"` and the server metadata
 * advertised the same. A client that did as it was told sent an `Authorization:
 * Basic` header (RFC 6749 section 2.3.1), the body carried no credentials, and
 * the exchange failed with `invalid_request`, which is what MCP clients
 * surfaced as "token exchange failed" after registering successfully.
 */

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
  /** why: kept for logging and metadata echo. */
  method: 'client_secret_basic' | 'client_secret_post';
}

/**
 * vendor: RFC 6749 requires each half to be form-urlencoded before base64, so
 * they are decoded on the way out.
 *
 * security: anything malformed returns null rather than a guess: a caller that
 * cannot be identified is not authenticated.
 */
function fromBasicHeader(header: string | null): ClientCredentials | null {
  if (!header) return null;

  const [scheme, ...rest] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'basic') return null;

  const encoded = rest.join(' ').trim();
  if (!encoded) return null;

  let decoded: string;
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    return null;
  }

  // why: split on the first colon only: a secret may legitimately contain one.
  const separator = decoded.indexOf(':');
  if (separator < 0) return null;

  try {
    const clientId = decodeURIComponent(decoded.slice(0, separator));
    const clientSecret = decodeURIComponent(decoded.slice(separator + 1));
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret, method: 'client_secret_basic' };
  } catch {
    // vendor: decodeURIComponent throws on a stray '%'. Some clients do not
    // encode at all, so fall back to the raw halves rather than rejecting them.
    const clientId = decoded.slice(0, separator);
    const clientSecret = decoded.slice(separator + 1);
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret, method: 'client_secret_basic' };
  }
}

/** invariant: the header wins when both are present, matching the precedence RFC 6749 gives it. */
export function readClientCredentials(
  authorizationHeader: string | null,
  body: Record<string, string>
): ClientCredentials | null {
  const basic = fromBasicHeader(authorizationHeader);
  if (basic) return basic;

  if (body.client_id && body.client_secret) {
    return {
      clientId: body.client_id,
      clientSecret: body.client_secret,
      method: 'client_secret_post',
    };
  }

  return null;
}

/**
 * why: `unusable` is separated from `mismatch` because the two mean different
 * things to whoever is looking at the logs. A mismatch is a client with the
 * wrong secret. An unusable digest is a row that cannot authenticate anybody (a
 * NULL column, or `client_secret_hash` missing entirely because migration 012
 * has not run on this database), and every client will fail against it until
 * that is fixed. Both answer `invalid_client` to the client; only one is the
 * server's fault.
 */
export function verifyClientSecret(
  storedHash: unknown,
  presentedSecret: string,
  hash: (value: string) => string,
  compare: (a: unknown, b: unknown) => boolean
): 'ok' | 'mismatch' | 'unusable' {
  if (typeof storedHash !== 'string' || storedHash.length === 0) return 'unusable';
  return compare(storedHash, hash(presentedSecret)) ? 'ok' : 'mismatch';
}

/** invariant: advertised in server metadata as the auth methods the token endpoint accepts. */
export const SUPPORTED_TOKEN_ENDPOINT_AUTH_METHODS = [
  'client_secret_basic',
  'client_secret_post',
] as const;
