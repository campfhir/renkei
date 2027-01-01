/**
 * Where an OpenID Connect provider's endpoints are, read from its
 * discovery document. Every address in it is fetched through `safeFetch`
 * by the caller: a document can name any host it likes.
 */

import { isRecord, isString } from '@renkei/guards';
import { oidcDiscoveryUrl } from '@/lib/oidc-discovery';
import { safeFetch } from '@/lib/safe-fetch';

export interface OidcEndpoints {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** False when the document could not be read and the endpoints are the Entra ones assumed from the issuer. */
  discovered: boolean;
}

/**
 * The Entra v2.0 endpoints for an issuer, for when its discovery document
 * cannot be read: what the organization's sign-in has always fallen back
 * on.
 */
export function entraEndpoints(issuer: string): OidcEndpoints {
  const trimmed = issuer.replace(/\/+$/, '');
  const base = trimmed.endsWith('/v2.0') ? trimmed.slice(0, -5) : trimmed;
  return {
    authorizationEndpoint: `${base}/oauth2/v2.0/authorize`,
    tokenEndpoint: `${base}/oauth2/v2.0/token`,
    jwksUri: `${base}/discovery/v2.0/keys`,
    discovered: false,
  };
}

/** The endpoints a discovery document names, or null when it does not name all three. */
export function endpointsFrom(document: unknown): OidcEndpoints | null {
  if (!isRecord(document)) return null;
  const { authorization_endpoint, token_endpoint, jwks_uri } = document;
  if (!isString(authorization_endpoint) || !isString(token_endpoint) || !isString(jwks_uri)) {
    return null;
  }
  return {
    authorizationEndpoint: authorization_endpoint,
    tokenEndpoint: token_endpoint,
    jwksUri: jwks_uri,
    discovered: true,
  };
}

/** The issuer's endpoints, or null when its document cannot be read. A blocked address throws. */
export async function discoverOidc(issuer: string): Promise<OidcEndpoints | null> {
  const response = await safeFetch(oidcDiscoveryUrl(issuer));
  if (!response.ok) return null;
  return endpointsFrom(await response.json().catch(() => null));
}
