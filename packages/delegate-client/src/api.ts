/**
 * The token side of the delegate, as a caller sees it: `delegateFetch`
 * looks like `fetch`, takes a grant reference instead of a token, and
 * answers the provider's own Response — status, headers and body as the
 * provider sent them. The Authorization header is attached by the
 * delegate; a caller that sets one has it dropped.
 *
 * Every token consumer in the web app and the workers becomes a consumer
 * of an `AuthedFetch` built here, and the word "accessToken" leaves those
 * processes.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  DelegateTransport,
  delegateConfigFromEnv,
  isConnectionFailure,
  type FetchLike,
} from './transport';
import { isRecord } from '@renkei/guards';

/** Whose grant a request rides on. One of subject, accountId or pending is required. */

/**
 * Strip trailing slashes by scanning from the end: the one-line regex
 * (`/\/+$/`) backtracks quadratically on a run of slashes that is not at
 * the very end, and this value comes from configuration.
 */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

export interface GrantRef {
  provider: string;
  /** The person, when the caller knows them by OIDC subject. */
  subject?: string;
  /** The provider account, when the caller already resolved the row (webhooks, workers). */
  accountId?: string;
  /** A just-exchanged token that is not a grant yet (the connect flow's identity calls). */
  pending?: string;
}

/**
 * `fetch` with the credential supplied by whoever built it, plus a stable
 * name for the grant behind it (`provider:account-or-subject`),
 * for the per-grant gates and caches that used to key on the token.
 */
export interface AuthedFetch {
  (url: string, init?: RequestInit): Promise<Response>;
  readonly grantKey: string;
}

/** The stable name of a grant: what the fetch layers gate and cache by. */
export function grantKeyOf(grant: GrantRef): string {
  return `${grant.provider}:${grant.accountId ?? grant.subject ?? grant.pending ?? ''}`;
}

/** An `AuthedFetch` from any fetch-shaped function and a grant name. */
export function authedFetch(
  send: (url: string, init?: RequestInit) => Promise<Response>,
  grantKey: string
): AuthedFetch {
  return Object.assign(send, { grantKey });
}

export interface DelegateFetchOptions {
  /** Follow redirects at the delegate (default) or hand the 3xx back untouched. */
  redirect?: 'follow' | 'manual';
  timeoutMs?: number;
}

/** The delegate's own refusal, when it never reached the provider; null for a provider answer. */
export function delegateRefusal(response: Response): string | null {
  return response.headers.get('x-delegate-error');
}

/** A Response that reads as the delegate refusing, for the cases where there is nothing to send. */
function refusal(type: string, status: number, message?: string): Response {
  return new Response(JSON.stringify({ error: { type, message } }), {
    status,
    headers: { 'content-type': 'application/json', 'x-delegate-error': type },
  });
}

/**
 * What the delegate's exchange answers: the handle that stands for the
 * tokens, and the identity-bearing, non-secret parts of the answer.
 */
export interface ExchangeOutcome {
  handle: string;
  expiresAt: string;
  scope: string | null;
  idToken: string | null;
  grantedScopes: string[] | null;
  hasRefreshToken: boolean;
  /** Salesforce: the org's API host (`instance_url`); null elsewhere. */
  instanceUrl: string | null;
  /** Salesforce: the identity URL naming the org and user (`id`); null elsewhere. */
  identityUrl: string | null;
}

/** Where a workspace's git should go instead of the host, for one operation. */
export interface GitProxy {
  /** `<delegate>/git/<ticket>/<host>/` — git's `url.<base>.insteadOf` target. */
  base: string;
  /** `https://<host>/` — what the remote URL starts with. */
  insteadOf: string;
  expiresAt: string;
}

export interface GrantDescription {
  provider: string;
  accountId: string;
  clientId: string;
  displayName: string;
  expiresAt: string;
  requestedScopes: string[];
  grantedScopes: string[] | null;
  metadata: Record<string, unknown>;
  subject: string | null;
}

/** What a remote MCP server's connect flow needs, from `mcp/prepare`. */
export type McpPrepared =
  | { authMode: 'none'; open: boolean }
  | {
      authMode: 'oauth';
      authorizationEndpoint: string;
      clientId: string;
      scope: string;
      resource: string;
      supportsPkce: boolean;
    };

export type McpPrepareFailure =
  | 'DISCOVERY_FAILED'
  | 'NEEDS_CLIENT'
  | 'REGISTRATION_FAILED'
  | 'unknown_server'
  | 'DELEGATE_UNCONFIGURED'
  | 'DELEGATE_UNREACHABLE';

export type GrantOpError =
  | 'DELEGATE_UNCONFIGURED'
  | 'DELEGATE_UNREACHABLE'
  | 'DELEGATE_ERROR'
  | 'unknown_provider'
  | 'NO_GRANT'
  | 'GRANT_UNREADABLE'
  | 'GRANT_REVOKED'
  | 'REFRESH_FAILED'
  | 'NOT_CONFIGURED'
  | 'EXCHANGE_FAILED'
  | 'NO_PENDING'
  /** An organization's account, and no admin's key is held to open it with. */
  | 'NEEDS_ADMIN'
  /** The provider account is already connected as somebody else's, or as the organization's. */
  | 'ACCOUNT_TAKEN';

const GRANT_OP_ERRORS: readonly GrantOpError[] = [
  'DELEGATE_UNCONFIGURED',
  'DELEGATE_UNREACHABLE',
  'unknown_provider',
  'NO_GRANT',
  'GRANT_UNREADABLE',
  'GRANT_REVOKED',
  'REFRESH_FAILED',
  'NOT_CONFIGURED',
  'EXCHANGE_FAILED',
  'NEEDS_ADMIN',
  'ACCOUNT_TAKEN',
  'NO_PENDING',
];

function grantOpError(type: string): GrantOpError {
  return GRANT_OP_ERRORS.find((known) => known === type) ?? 'DELEGATE_ERROR';
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export class DelegateGrants {
  constructor(
    private readonly transport: DelegateTransport,
    private readonly url: string | null,
    private readonly apiKey: string | null,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init)
  ) {}

  static fromEnv(fetchImpl?: FetchLike): DelegateGrants {
    const config = delegateConfigFromEnv();
    return new DelegateGrants(
      new DelegateTransport(config, fetchImpl),
      config?.url ?? null,
      config?.apiKey ?? null,
      fetchImpl
    );
  }

  /**
   * One request to the provider on the grant. `init` is an ordinary
   * RequestInit; its body may be a string, bytes, URLSearchParams or
   * FormData (the multipart boundary is worked out here, the way fetch
   * would), never a stream.
   */
  async fetch(
    grant: GrantRef,
    url: string,
    init: RequestInit = {},
    options: DelegateFetchOptions = {}
  ): Promise<Response> {
    if (!this.url || !this.apiKey) return refusal('DELEGATE_UNCONFIGURED', 503);
    // Let the platform serialize the body (FormData boundaries, URLSearchParams
    // encoding) by building the request it would have sent, then reading it.
    const staged = new Request(url, {
      method: init.method ?? 'GET',
      headers: init.headers,
      body: init.body,
    });
    const forward: Record<string, string> = {};
    staged.headers.forEach((value, name) => {
      if (name.toLowerCase() !== 'authorization') forward[name] = value;
    });
    const method = staged.method.toUpperCase();
    // A caller's own `redirect: 'manual'` wins over the fetcher's default.
    const redirect = init.redirect === 'manual' ? 'manual' : (options.redirect ?? 'follow');
    const body =
      method === 'GET' || method === 'HEAD' ? undefined : Buffer.from(await staged.arrayBuffer());
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.apiKey}`,
      'content-type': 'application/octet-stream',
      'x-delegate-grant': JSON.stringify(grant),
      'x-delegate-url': url,
      'x-delegate-method': method,
      'x-delegate-headers': JSON.stringify(forward),
      'x-delegate-redirect': redirect,
    };
    if (options.timeoutMs) headers['x-delegate-timeout-ms'] = String(options.timeoutMs);
    // A read of the provider (GET, HEAD) is sent again, once, after a
    // dropped connection to the delegate — the same stale-socket case
    // transport.ts retries for its own reads; a write is sent once.
    const retries = method === 'GET' || method === 'HEAD' ? 1 : 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.fetchImpl(`${this.url}/v1/api`, {
          method: 'POST',
          headers,
          body,
          // The delegate hands a 3xx back when asked to (or when it points
          // off the provider's hosts); a manual caller must see it as is, so
          // this hop to the delegate must not follow it either. Without this,
          // fetch follows Graph's /content 302 here and the caller gets the
          // file's bytes as a 200 instead of the download link.
          redirect,
          signal: init.signal ?? undefined,
        });
      } catch (error) {
        if (attempt < retries && isConnectionFailure(error) && !init.signal?.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        return refusal(
          'DELEGATE_UNREACHABLE',
          503,
          error instanceof Error ? error.message : undefined
        );
      }
    }
  }

  /** An `AuthedFetch` bound to one grant, for the clients that take a fetcher. */
  fetcher(grant: GrantRef, options: DelegateFetchOptions = {}): AuthedFetch {
    return authedFetch((url, init) => this.fetch(grant, url, init, options), grantKeyOf(grant));
  }

  async exchange(input: {
    provider: string;
    form: Record<string, string>;
    directoryTenantId?: string;
    /** Which of a provider's registered connectors the code is for (Salesforce: the org). */
    org?: string;
  }): Promise<Result<ExchangeOutcome, GrantOpError>> {
    const answer = await this.transport.call('oauth/exchange', { ...input });
    if (!answer.ok) return err(grantOpError(answer.err.type), { message: answer.err.message });
    const value = answer.val;
    if (typeof value.handle !== 'string' || typeof value.expiresAt !== 'string')
      return err('DELEGATE_ERROR');
    return ok({
      handle: value.handle,
      expiresAt: value.expiresAt,
      scope: typeof value.scope === 'string' ? value.scope : null,
      idToken: typeof value.idToken === 'string' ? value.idToken : null,
      grantedScopes: Array.isArray(value.grantedScopes) ? stringsOf(value.grantedScopes) : null,
      hasRefreshToken: value.hasRefreshToken === true,
      instanceUrl: typeof value.instanceUrl === 'string' ? value.instanceUrl : null,
      identityUrl: typeof value.identityUrl === 'string' ? value.identityUrl : null,
    });
  }

  async commit(input: {
    provider: string;
    handle: string;
    subject: string;
    accountId: string;
    displayName: string;
    clientId?: string;
    requestedScopes: string[];
    /** For an opaque token: what the exchange answer said was granted (its `scope`, split). */
    grantedScopes?: string[];
    metadata: Record<string, unknown>;
  }): Promise<Result<void, GrantOpError>> {
    const answer = await this.transport.call('grant/commit', { ...input });
    return answer.ok
      ? ok(undefined)
      : err(grantOpError(answer.err.type), { message: answer.err.message });
  }

  /**
   * Store a credential the person typed in — an Atlassian API token — as a
   * grant, for a provider the delegate marks as taking one. The secret
   * travels to the delegate once, here, and never comes back: the web app
   * checks it by making a call through `fetcher` afterwards.
   */
  async store(input: {
    provider: string;
    subject: string;
    accountId: string;
    displayName: string;
    secret: string;
    metadata: Record<string, unknown>;
  }): Promise<Result<void, GrantOpError>> {
    const answer = await this.transport.call('grant/store', { ...input });
    return answer.ok
      ? ok(undefined)
      : err(grantOpError(answer.err.type), { message: answer.err.message });
  }

  async describe(grant: GrantRef): Promise<Result<GrantDescription, GrantOpError>> {
    const answer = await this.transport.call('grant/describe', { ...grant }, { retry: true });
    if (!answer.ok) return err(grantOpError(answer.err.type));
    const value = answer.val;
    if (typeof value.accountId !== 'string') return err('DELEGATE_ERROR');
    return ok({
      provider: typeof value.provider === 'string' ? value.provider : grant.provider,
      accountId: value.accountId,
      clientId: typeof value.clientId === 'string' ? value.clientId : '',
      displayName: typeof value.displayName === 'string' ? value.displayName : '',
      expiresAt: typeof value.expiresAt === 'string' ? value.expiresAt : '',
      requestedScopes: stringsOf(value.requestedScopes),
      grantedScopes: Array.isArray(value.grantedScopes) ? stringsOf(value.grantedScopes) : null,
      metadata: isRecord(value.metadata) ? value.metadata : {},
      subject: typeof value.subject === 'string' ? value.subject : null,
    });
  }

  /**
   * Seal the tokens behind `handle` as the ORGANIZATION's sign-in to a
   * remote MCP server (`mcp:<id>`), where `commit` would seal them as one
   * person's grant. The delegate seals them with the deployment key onto
   * the server's row; from then on they are everybody's.
   */
  async mcpCommitOrg(input: {
    provider: string;
    handle: string;
  }): Promise<Result<void, GrantOpError>> {
    const answer = await this.transport.call('mcp/commit-org', { ...input });
    return answer.ok
      ? ok(undefined)
      : err(grantOpError(answer.err.type), { message: answer.err.message });
  }

  /**
   * Discovery and client registration for a remote MCP server, run by the
   * delegate (the process that dials MCP servers and holds their client
   * secrets). Answers what the authorize redirect needs; nothing secret.
   */
  async mcpPrepare(input: {
    serverId: string;
    redirectUri: string;
    /** Discover again even when the row already has metadata. */
    refresh?: boolean;
  }): Promise<Result<McpPrepared, McpPrepareFailure>> {
    const answer = await this.transport.call('mcp/prepare', { ...input });
    if (!answer.ok) {
      const known: McpPrepareFailure[] = [
        'NEEDS_CLIENT',
        'REGISTRATION_FAILED',
        'unknown_server',
        'DELEGATE_UNCONFIGURED',
        'DELEGATE_UNREACHABLE',
      ];
      return err(known.find((type) => type === answer.err.type) ?? 'DISCOVERY_FAILED', {
        message: answer.err.message,
      });
    }
    const value = answer.val;
    if (value.authMode === 'none') return ok({ authMode: 'none', open: value.open === true });
    if (
      typeof value.authorizationEndpoint !== 'string' ||
      typeof value.clientId !== 'string' ||
      typeof value.resource !== 'string'
    ) {
      return err('DISCOVERY_FAILED');
    }
    return ok({
      authMode: 'oauth',
      authorizationEndpoint: value.authorizationEndpoint,
      clientId: value.clientId,
      scope: typeof value.scope === 'string' ? value.scope : '',
      resource: value.resource,
      supportsPkce: value.supportsPkce !== false,
    });
  }

  /** Revoke at the provider where one can (Zoom, OnBase), then delete our copy. */
  async revoke(input: {
    provider: string;
    accountId: string;
  }): Promise<Result<{ revokedAtProvider: boolean }, GrantOpError>> {
    const answer = await this.transport.call('grant/revoke', { ...input });
    if (!answer.ok) return err(grantOpError(answer.err.type));
    return ok({ revokedAtProvider: answer.val.revokedAtProvider === true });
  }

  async delete(input: {
    provider: string;
    accountId: string;
  }): Promise<Result<void, GrantOpError>> {
    const answer = await this.transport.call('grant/delete', { ...input });
    return answer.ok ? ok(undefined) : err(grantOpError(answer.err.type));
  }

  /**
   * A ticket for git over HTTPS through the delegate: the sandbox worker's
   * git is pointed at `base` in place of `insteadOf` for one clone, pull or
   * push, and the delegate attaches the person's token on the way to the
   * host. No token reaches the sandbox. `base` is built from
   * DELEGATE_GIT_URL (the delegate's address as the sandbox worker reaches
   * it), else DELEGATE_WORKER_URL.
   */
  async gitTicket(input: {
    provider: string;
    subject: string;
    write: boolean;
    /** `owner/repo` the ticket may reach, and no other. */
    repo: string;
  }): Promise<Result<GitProxy, GrantOpError>> {
    const answer = await this.transport.call('grant/git-ticket', { ...input });
    if (!answer.ok) return err(grantOpError(answer.err.type));
    const ticket = answer.val.ticket;
    const host = answer.val.host;
    const insteadOf = answer.val.insteadOf;
    const expiresAt = answer.val.expiresAt;
    if (
      typeof ticket !== 'string' ||
      typeof host !== 'string' ||
      typeof insteadOf !== 'string' ||
      typeof expiresAt !== 'string'
    ) {
      return err('DELEGATE_ERROR');
    }
    const origin = stripTrailingSlashes(process.env.DELEGATE_GIT_URL?.trim() || this.url || '');
    if (!origin) return err('DELEGATE_UNCONFIGURED');
    return ok({ base: `${origin}/git/${ticket}/${host}/`, insteadOf, expiresAt });
  }
}

let shared: DelegateGrants | null = null;

/** The process-wide grant client, built once from the environment. */
export function delegateGrants(): DelegateGrants {
  shared ??= DelegateGrants.fromEnv();
  return shared;
}

/** Tests: replace the process-wide grant client (null restores the env-built one). */
export function setDelegateGrants(client: DelegateGrants | null): void {
  shared = client;
}

/** The common case in one call: a fetcher for a person's grant on a provider. */
export function grantFetch(grant: GrantRef, options?: DelegateFetchOptions): AuthedFetch {
  return delegateGrants().fetcher(grant, options);
}
