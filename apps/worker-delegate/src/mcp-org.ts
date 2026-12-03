/**
 * The organization's credential on a remote MCP server (`auth_mode = 'org'`,
 * docs/mcp-connector-design.md): one credential for everybody, where a
 * person's grant is one credential each.
 *
 * It is not a grant. A grant is sealed under its owner's key and opens only
 * while that person's key is delegated; this is sealed with the deployment
 * key (`TOKEN_ENCRYPTION_KEY`), like every secret that is the organization's
 * and nobody's in particular, so it works for whoever asks, whoever typed it
 * in, and any admin can replace or remove it. It lives on the server's own
 * row and is opened only here.
 *
 * Three kinds: a bearer token and an API key in a named header are sent as
 * typed and never change; the tokens of an OAuth sign-in an admin completed
 * for everybody are refreshed here when due (and once more when the server
 * answers 401), behind the same cross-process lock a grant's refresh takes.
 */

import { getDataStore } from '@renkei/db';
import { decrypt, encrypt } from '@renkei/crypto';
import {
  getSealedOrgCredential,
  mcpProvider,
  parseOrgTokens,
  serializeOrgTokens,
  updateServer,
  type McpOrgTokens,
} from '@renkei/connector-mcp';
import type { ProviderAdapter } from '@renkei/provider-grants';
import type { DelegateLogger } from './grants';

const COMPONENT = 'worker-delegate/mcp-org';
/** Refresh ahead of expiry by this much, as a grant's refresh does. */
const REFRESH_MARGIN_MS = 2 * 60_000;
/** The lock's `account_id`: there is one organization credential per server. */
const LOCK_ACCOUNT = 'organization';
/** A lock older than this belongs to a crashed process and is taken over. */
const STALE_LOCK_MS = 5 * 60_000;

export type OrgCredentialError =
  /** Nothing is stored: no key typed in, no sign-in completed. */
  | 'NOT_CONFIGURED'
  /** No key of the ring opens what is stored, or it is not what its kind says. */
  | 'GRANT_UNREADABLE'
  | 'REFRESH_FAILED'
  /** The server's authorization server withdrew the sign-in; an admin has to sign in again. */
  | 'GRANT_REVOKED';

/** The header a request carries, and whether a 401 is worth one refresh. */
export interface OrgCredential {
  header: string;
  value: string;
  refreshable: boolean;
}

export type OrgCredentialResult =
  { ok: true; credential: OrgCredential } | { ok: false; error: OrgCredentialError };

/** What refreshing needs from the server's own registration. */
export interface OrgRefresh {
  clientId: string;
  /** Null when the server has no token endpoint on record (discovery never ran). */
  adapter: ProviderAdapter | null;
}

function bearer(tokens: McpOrgTokens): OrgCredential {
  return {
    header: 'authorization',
    value: `Bearer ${tokens.accessToken}`,
    refreshable: tokens.refreshToken !== '',
  };
}

async function waitForLock(provider: string): Promise<void> {
  const locks = getDataStore().providerGrants;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const lockedAt = await locks.findRefreshLock(provider, LOCK_ACCOUNT);
    if (!lockedAt) return;
    if (Date.now() - lockedAt.getTime() > STALE_LOCK_MS) {
      await locks.releaseRefreshLock(provider, LOCK_ACCOUNT);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(50 * 2 ** attempt, 500)));
  }
}

export class OrgCredentials {
  constructor(
    private readonly encryptionKey: Buffer,
    private readonly logger: DelegateLogger
  ) {}

  /**
   * The credential to send for this server, refreshed when it is an OAuth
   * sign-in that is about to expire or `force` says the server just
   * refused the one we had.
   */
  async open(
    server: { id: string; name: string },
    refresh: OrgRefresh,
    force = false
  ): Promise<OrgCredentialResult> {
    const read = await this.read(server);
    if (!read.ok) return read;
    if (read.kind !== 'oauth') {
      return {
        ok: true,
        credential: { header: read.header, value: read.value, refreshable: false },
      };
    }
    const tokens = read.tokens;
    const due = tokens.expiresAt > 0 && tokens.expiresAt - Date.now() < REFRESH_MARGIN_MS;
    if (!(due || force) || !tokens.refreshToken) return { ok: true, credential: bearer(tokens) };
    return this.refresh(server, tokens, refresh);
  }

  /** Seal the tokens of an organization sign-in onto the server's row. */
  async store(serverId: string, tokens: McpOrgTokens): Promise<boolean> {
    const saved = await updateServer(serverId, {
      encryptedOrgCredential: encrypt(serializeOrgTokens(tokens), this.encryptionKey),
    });
    return saved.ok;
  }

  private async read(server: {
    id: string;
    name: string;
  }): Promise<
    | { ok: true; kind: 'static'; header: string; value: string }
    | { ok: true; kind: 'oauth'; tokens: McpOrgTokens }
    | { ok: false; error: OrgCredentialError }
  > {
    const stored = await getSealedOrgCredential(server.id);
    if (!stored.ok) return { ok: false, error: 'GRANT_UNREADABLE' };
    if (!stored.val) return { ok: false, error: 'NOT_CONFIGURED' };
    const opened = decrypt(stored.val.sealed, this.encryptionKey);
    if (!opened.ok) {
      // A key dropped from the ring too early (DEPLOYMENT.md, "Rotating
      // TOKEN_ENCRYPTION_KEY"): nothing here can fix it, an admin re-enters it.
      this.logger.error(
        'the organization credential of the MCP server "{serverName}" could not be opened with the deployment key; every request to the server is refused until an admin enters it again',
        { component: COMPONENT, serverId: server.id, serverName: server.name }
      );
      return { ok: false, error: 'GRANT_UNREADABLE' };
    }
    if (stored.val.kind === 'bearer') {
      return { ok: true, kind: 'static', header: 'authorization', value: `Bearer ${opened.val}` };
    }
    if (stored.val.kind === 'header') {
      if (!stored.val.header) return { ok: false, error: 'NOT_CONFIGURED' };
      return { ok: true, kind: 'static', header: stored.val.header, value: opened.val };
    }
    const tokens = parseOrgTokens(opened.val);
    // A key left over from before the server was switched to a sign-in.
    if (!tokens) return { ok: false, error: 'NOT_CONFIGURED' };
    return { ok: true, kind: 'oauth', tokens };
  }

  private async refresh(
    server: { id: string; name: string },
    tokens: McpOrgTokens,
    refresh: OrgRefresh
  ): Promise<OrgCredentialResult> {
    const about = { component: COMPONENT, serverId: server.id, serverName: server.name };
    if (!refresh.adapter) {
      this.logger.warn(
        'the organization sign-in to the MCP server "{serverName}" is due a token refresh, but the server has no token endpoint on record; the request was refused',
        about
      );
      return { ok: false, error: 'REFRESH_FAILED' };
    }
    const provider = mcpProvider(server.id);
    const locks = getDataStore().providerGrants;
    const held = await locks
      .acquireRefreshLock(provider, LOCK_ACCOUNT, new Date())
      .catch(() => false);
    if (!held) {
      // Someone else is refreshing: wait them out and use what they stored.
      await waitForLock(provider);
      const again = await this.read(server);
      if (!again.ok) return again;
      if (again.kind !== 'oauth') return { ok: false, error: 'NOT_CONFIGURED' };
      return { ok: true, credential: bearer(again.tokens) };
    }
    try {
      const refreshed = await refresh.adapter.refreshTokens(refresh.clientId, tokens.refreshToken);
      if (!refreshed.ok) {
        if (refreshed.err.type === 'GRANT_REVOKED') {
          // The one verdict that removes a credential: it will never work again.
          await updateServer(server.id, { encryptedOrgCredential: null });
          this.logger.error(
            'the organization sign-in to the MCP server "{serverName}" was withdrawn by its authorization server; the stored sign-in was removed and nobody can use the server until an admin signs in again',
            about
          );
          return { ok: false, error: 'GRANT_REVOKED' };
        }
        this.logger.warn(
          'the organization sign-in to the MCP server "{serverName}" could not be refreshed; the request was refused and the stored sign-in stays: {error}',
          { ...about, error: refreshed.err.message ?? refreshed.err.type }
        );
        return { ok: false, error: 'REFRESH_FAILED' };
      }
      const next: McpOrgTokens = {
        accessToken: refreshed.val.accessToken,
        refreshToken: refreshed.val.refreshToken,
        expiresAt: refreshed.val.expiresAt.getTime(),
      };
      if (!(await this.store(server.id, next))) {
        this.logger.error(
          'the organization sign-in to the MCP server "{serverName}" was refreshed, but the new tokens were not saved; this request goes out on them and the next refreshes again',
          about
        );
      }
      return { ok: true, credential: bearer(next) };
    } finally {
      await locks.releaseRefreshLock(provider, LOCK_ACCOUNT).catch(() => undefined);
    }
  }
}
