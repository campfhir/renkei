/**
 * The Power BI app registration, from the database.
 *
 * Connector 'powerbi': a FOURTH Entra app registration (entra.microsoft.com →
 * App registrations, Web platform, delegated permissions on "Power BI
 * Service" — the API Power BI's scopes live under) through which a person
 * grants Renkei the right to work in Power BI as them. Its own app, row,
 * grant provider (POWERBI) and capability key, as Entra Developer has: an
 * Entra token is minted for one resource, so Power BI cannot ride the
 * Microsoft 365 grant even if it wanted to. The shape is the same: client
 * id, directory (tenant) id and scopes are settings; the client secret is
 * sealed with the deployment key.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { logger } from '@/lib/logger';
import { DEFAULT_POWERBI_SCOPES } from '@/lib/powerbi-scopes';
import type { MicrosoftApp } from '@/lib/microsoft-app';

export const POWERBI_CONNECTOR = 'powerbi';
export { DEFAULT_POWERBI_SCOPES };

/** The tenant's Power BI app registration, or null when not (fully) configured. */
export async function getPowerBiApp(origin: string): Promise<MicrosoftApp | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the Power BI registration cannot be read; no Power BI connection can start',
      { component: 'connectors/powerbi' }
    );
    return null;
  }

  const configResult = await readConnectorConfigCached(POWERBI_CONNECTOR, keyResult.val);
  if (!configResult.ok) {
    logger.error(
      'the Power BI connector config could not be read; no Power BI connection can start',
      { component: 'connectors/powerbi' }
    );
    return null;
  }
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const clientId = config.settings.clientId;
  const directoryTenantId = config.settings.directoryTenantId;
  const clientSecret = config.secrets.clientSecret;
  if (
    typeof clientId !== 'string' ||
    !clientId ||
    typeof directoryTenantId !== 'string' ||
    !directoryTenantId ||
    !clientSecret
  ) {
    logger.warn(
      'the Power BI connector is switched on but its config lacks a client id, directory id or client secret; no Power BI connection can start',
      { component: 'connectors/powerbi' }
    );
    return null;
  }

  const scopes =
    typeof config.settings.scopes === 'string' && config.settings.scopes
      ? config.settings.scopes
      : DEFAULT_POWERBI_SCOPES;
  const redirectUri =
    typeof config.settings.redirectUri === 'string' && config.settings.redirectUri
      ? config.settings.redirectUri
      : `${origin}/api/oauth/callback`;

  return { clientId, clientSecret, directoryTenantId, scopes, redirectUri };
}
