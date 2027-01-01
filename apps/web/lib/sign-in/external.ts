/**
 * Which account a provider's callback is for: the code exchanged, the
 * answer checked, and the account named the way a login row names it.
 * Whether that account is a person is lib/sign-in/logins.ts's to say.
 *
 * Every request goes out through `safeFetch`; a test hands in its own.
 */

import { isRecord, isString } from '@renkei/guards';
import type { LoginAccount } from '@renkei/db';
import { verifyIdTokenClaims } from '@/lib/oidc-id-token';
import { safeFetch } from '@/lib/safe-fetch';
import { discoverOidc, type OidcEndpoints } from './discovery';
import { verifiedIdToken, type FetchKeys } from './id-token';
import { GITHUB_ISSUER, GITHUB_OAUTH, OIDC_VENDORS, type ExternalProvider } from './providers';

const GITHUB_API = 'https://api.github.com';

export interface ExternalAccount {
  account: LoginAccount;
  /** The account's address as its provider gives it, to show the person which account a login is. */
  email: string | null;
  name: string | null;
}

export type AccountResult = { ok: true; found: ExternalAccount } | { ok: false; reason: string };

export interface CodeExchange {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string | null;
}

/** What a request here carries: the shape `safeFetch` takes. */
export interface ExternalRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface ExternalDeps {
  fetch?: (url: string, init?: ExternalRequest) => Promise<Response>;
  discover?: (issuer: string) => Promise<OidcEndpoints | null>;
  fetchKeys?: FetchKeys;
  now?: number;
}

const refused = (reason: string): AccountResult => ({ ok: false, reason });

function tokenRequest(exchange: CodeExchange): ExternalRequest {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: exchange.clientId,
      client_secret: exchange.clientSecret,
      code: exchange.code,
      redirect_uri: exchange.redirectUri,
      ...(exchange.codeVerifier ? { code_verifier: exchange.codeVerifier } : {}),
    }).toString(),
  };
}

/** A Microsoft or Google account, from the id_token its code buys. */
export async function accountFromOidc(
  provider: Exclude<ExternalProvider, 'github'>,
  exchange: CodeExchange & { nonce: string },
  deps: ExternalDeps = {}
): Promise<AccountResult> {
  const vendor = OIDC_VENDORS[provider];
  const fetch = deps.fetch ?? safeFetch;

  const endpoints = await (deps.discover ?? discoverOidc)(vendor.discoveryIssuer);
  if (!endpoints) return refused('the discovery document could not be read');

  const response = await fetch(endpoints.tokenEndpoint, tokenRequest(exchange));
  if (!response.ok) return refused(`the code was not exchanged (${response.status})`);
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body) || !isString(body.id_token)) return refused('no id_token came back');

  const verified = await verifiedIdToken(body.id_token, endpoints.jwksUri, {
    fetch: deps.fetchKeys,
    now: deps.now,
  });
  if (!verified.ok) return refused(`the id_token's signature did not verify: ${verified.reason}`);
  const claims = verified.claims;

  const issuer = vendor.issuerFor(claims);
  if (!issuer) return refused('the id_token does not say which tenant issued it');
  const problem = verifyIdTokenClaims(
    claims,
    { issuer, clientId: exchange.clientId, nonce: exchange.nonce },
    deps.now === undefined ? undefined : Math.floor(deps.now / 1000)
  );
  if (problem) return refused(problem);
  if (!isString(claims.sub) || !claims.sub) return refused('the id_token names no account');

  return {
    ok: true,
    found: {
      account: { provider, issuer, externalId: claims.sub },
      email:
        isString(claims.email) && claims.email.includes('@') ? claims.email.toLowerCase() : null,
      name: isString(claims.name) ? claims.name : null,
    },
  };
}

/** The address GitHub has verified and the account calls its first, or null. */
export function primaryVerifiedEmail(emails: unknown): string | null {
  if (!Array.isArray(emails)) return null;
  for (const entry of emails) {
    if (isRecord(entry) && entry.primary === true && entry.verified === true) {
      return isString(entry.email) ? entry.email.toLowerCase() : null;
    }
  }
  return null;
}

/** A GitHub account: OAuth, so the account is read from the API with the token the code buys. */
export async function accountFromGithub(
  exchange: CodeExchange,
  deps: ExternalDeps = {}
): Promise<AccountResult> {
  const fetch = deps.fetch ?? safeFetch;

  const response = await fetch(GITHUB_OAUTH.tokenUrl, tokenRequest(exchange));
  if (!response.ok) return refused(`the code was not exchanged (${response.status})`);
  const body: unknown = await response.json().catch(() => null);
  // GitHub answers 200 with an `error` when it refuses a code.
  if (!isRecord(body) || !isString(body.access_token)) return refused('no access token came back');

  const headers = {
    Authorization: `Bearer ${body.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'renkei',
  };
  const userResponse = await fetch(`${GITHUB_API}/user`, { headers });
  if (!userResponse.ok) return refused(`the account could not be read (${userResponse.status})`);
  const user: unknown = await userResponse.json().catch(() => null);
  // The numeric id is the account; a login name can be given up and taken by someone else.
  if (!isRecord(user) || typeof user.id !== 'number' || !Number.isSafeInteger(user.id)) {
    return refused('the account has no id');
  }

  const emailsResponse = await fetch(`${GITHUB_API}/user/emails`, { headers });
  const email = emailsResponse.ok
    ? primaryVerifiedEmail(await emailsResponse.json().catch(() => null))
    : null;

  return {
    ok: true,
    found: {
      account: { provider: 'github', issuer: GITHUB_ISSUER, externalId: String(user.id) },
      email,
      name: isString(user.name) ? user.name : isString(user.login) ? user.login : null,
    },
  };
}
