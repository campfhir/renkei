/**
 * invariant: connector 'zoom' is a user-managed General app
 * (marketplace.zoom.us → Develop → Build App) through which a user grants
 * Renkei access to their own meetings and recordings.
 *
 * security: client id and scopes are settings; the client secret and the
 * webhook Secret Token (Features → Access in the Marketplace app) are
 * sealed with the deployment key.
 *
 * vendor: the Secret Token is what verifies webhook deliveries AND answers
 * Zoom's endpoint.url_validation challenge. Without it the webhook route
 * refuses everything, by design.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { logger } from '@/lib/logger';

export const ZOOM_CONNECTOR = 'zoom';

// why: the scope catalog lives in zoom-scopes.ts (pure data, client-importable,
// because the admin form renders it as checkboxes). It is re-exported here
// for the server routes that already import it from this module.
import { DEFAULT_ZOOM_SCOPES } from '@/lib/zoom-scopes';
export { DEFAULT_ZOOM_SCOPES };

export interface ZoomApp {
  clientId: string;
  clientSecret: string;
  /** invariant: the Marketplace webhook Secret Token; null until the admin saves one. */
  secretToken: string | null;
  scopes: string;
  redirectUri: string;
}

/** invariant: null when the tenant's Zoom app is not (fully) configured. */
export async function getZoomApp(origin: string): Promise<ZoomApp | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the Zoom registration cannot be read; no Zoom flow can start',
      { component: 'connectors/zoom' }
    );
    return null;
  }

  const configResult = await readConnectorConfigCached(ZOOM_CONNECTOR, keyResult.val);
  if (!configResult.ok) {
    logger.error('the Zoom connector config could not be read; no Zoom flow can start', {
      component: 'connectors/zoom',
    });
    return null;
  }
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const clientId = config.settings.clientId;
  const clientSecret = config.secrets.clientSecret;
  if (typeof clientId !== 'string' || !clientId || !clientSecret) {
    logger.warn(
      'the Zoom connector is switched on but its config lacks a client id or client secret; no Zoom flow can start',
      { component: 'connectors/zoom' }
    );
    return null;
  }

  const secretToken =
    typeof config.secrets.secretToken === 'string' && config.secrets.secretToken
      ? config.secrets.secretToken
      : null;
  const scopes =
    typeof config.settings.scopes === 'string' && config.settings.scopes
      ? config.settings.scopes
      : DEFAULT_ZOOM_SCOPES;
  const redirectUri =
    typeof config.settings.redirectUri === 'string' && config.settings.redirectUri
      ? config.settings.redirectUri
      : `${origin}/api/oauth/callback`;

  return { clientId, clientSecret, secretToken, scopes, redirectUri };
}
