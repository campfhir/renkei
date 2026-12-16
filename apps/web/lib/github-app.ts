/**
 * invariant: client id and scopes (Renkei's own capability ceiling) live in
 * connector_configs (provider 'github'); the client secret is sealed with the
 * deployment key. The App ID and the slug for the installation link the connect
 * card shows are not secret, so they live in `settings` beside the client id.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { logger } from '@/lib/logger';
import { usableGitHubCeiling, DEFAULT_GITHUB_SCOPES } from '@/lib/github-scopes';

export { DEFAULT_GITHUB_SCOPES };

export const GITHUB_CONNECTOR = 'github';

export interface GitHubApp {
  clientId: string;
  clientSecret: string;
  /** invariant: Renkei's own capability ceiling, never sent to GitHub (see github-scopes.ts). */
  scopes: string;
  redirectUri: string;
  /**
   * invariant: the App's public slug (github.com/apps/<slug>), for the install
   * link. Empty until set.
   */
  appSlug: string;
  /**
   * invariant: verifies inbound webhook deliveries
   * (app/api/webhooks/github/route.ts); null until an operator sets one.
   */
  webhookSecret: string | null;
}

/**
 * invariant: null means the App is not fully configured. The caller answers
 * 503, because without an app registration no GitHub flow can start.
 *
 * why: `origin` supplies the default redirect URI so authorize and
 * token-exchange always derive the same value.
 */
export async function getGitHubApp(origin: string): Promise<GitHubApp | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the GitHub registration cannot be read; no GitHub flow can start',
      { component: 'connectors/github' }
    );
    return null;
  }

  const configResult = await readConnectorConfigCached(GITHUB_CONNECTOR, keyResult.val);
  if (!configResult.ok) {
    logger.error('the GitHub connector config could not be read; no GitHub flow can start', {
      component: 'connectors/github',
    });
    return null;
  }
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const clientId = config.settings.clientId;
  const clientSecret = config.secrets.clientSecret;
  if (typeof clientId !== 'string' || !clientId || !clientSecret) {
    logger.warn(
      'the GitHub connector is switched on but its config lacks a client id or client secret; no GitHub flow can start',
      { component: 'connectors/github' }
    );
    return null;
  }

  const scopes = usableGitHubCeiling(
    typeof config.settings.scopes === 'string' ? config.settings.scopes : null
  ).join(' ');
  const redirectUri =
    typeof config.settings.redirectUri === 'string' && config.settings.redirectUri
      ? config.settings.redirectUri
      : `${origin}/api/oauth/callback`;
  const appSlug = typeof config.settings.appSlug === 'string' ? config.settings.appSlug : '';

  const webhookSecret =
    typeof config.secrets.webhookSecret === 'string' && config.secrets.webhookSecret
      ? config.secrets.webhookSecret
      : null;

  return { clientId, clientSecret, scopes, redirectUri, appSlug, webhookSecret };
}
