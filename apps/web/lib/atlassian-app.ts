/**
 * invariant: nothing about the Atlassian app lives in the environment.
 * Client id, scopes and redirect URI are connector configuration
 * (connector_configs, provider 'atlassian'), the client secret is sealed
 * with the deployment key, and an org admin stores it through the
 * connectors API.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { logger } from '@/lib/logger';

export const ATLASSIAN_CONNECTOR = 'atlassian';
/**
 * why: JSM and Ops scopes sit on a second app ("Renkei JSM") with its own
 * grant. Atlassian enforces every scope an endpoint lists, and the consent
 * URL has a length cliff, so the combined set does not fit on one app.
 */
export const ATLASSIAN_JSM_CONNECTOR = 'atlassian-jsm';
/**
 * why: a third app ("Renkei Confluence") with its own grant. Confluence is
 * its own product API, not the Jira/JSM site's, so it shares a consent-URL
 * budget with neither.
 */
export const ATLASSIAN_CONFLUENCE_CONNECTOR = 'atlassian-confluence';
/**
 * vendor: Bitbucket Cloud has an OAuth system of its own. The consumer is
 * registered on bitbucket.org, not developer.atlassian.com, tokens come
 * from bitbucket.org's token endpoint, and the API lives at
 * api.bitbucket.org.
 *
 * why: grouped with the others because it is the same vendor and the same
 * connect-per-product shape, not because it shares any plumbing with 3LO.
 */
export const ATLASSIAN_BITBUCKET_CONNECTOR = 'atlassian-bitbucket';
/**
 * why: Jira administration is a fifth app ("Renkei Jira Admin") on its own
 * grant, with classic scopes (atlassian-scopes.ts says why), so only Jira
 * admins ever consent to it and an org admin can switch it off on its own.
 * Its 3LO mechanics and callback are those of the Jira, JSM and Confluence
 * apps.
 */
export const ATLASSIAN_ADMIN_CONNECTOR = 'atlassian-admin';

// why: the scope catalog lives in atlassian-scopes.ts, pure data a client
// component can import (the admin form draws it as checkboxes). It is
// re-exported here for the server routes that already import it from this
// module.
import {
  DEFAULT_ATLASSIAN_SCOPES,
  DEFAULT_ATLASSIAN_JSM_SCOPES,
  DEFAULT_ATLASSIAN_CONFLUENCE_SCOPES,
  DEFAULT_ATLASSIAN_BITBUCKET_SCOPES,
  DEFAULT_ATLASSIAN_ADMIN_SCOPES,
  usableAtlassianCeiling,
  usableAtlassianJsmCeiling,
  usableAtlassianConfluenceCeiling,
  usableAtlassianBitbucketCeiling,
  usableAtlassianAdminCeiling,
} from '@/lib/atlassian-scopes';
export {
  DEFAULT_ATLASSIAN_SCOPES,
  DEFAULT_ATLASSIAN_JSM_SCOPES,
  DEFAULT_ATLASSIAN_CONFLUENCE_SCOPES,
  DEFAULT_ATLASSIAN_BITBUCKET_SCOPES,
  DEFAULT_ATLASSIAN_ADMIN_SCOPES,
};

export interface AtlassianApp {
  clientId: string;
  clientSecret: string;
  scopes: string;
  redirectUri: string;
}

/**
 * why: null is an app not (fully) configured, and the caller answers 503:
 * without an app registration no Atlassian flow can start.
 *
 * invariant: `origin` supplies the default redirect URI, so authorize and
 * token exchange always derive the same value.
 */
export async function getAtlassianApp(origin: string): Promise<AtlassianApp | null> {
  return readApp(origin, ATLASSIAN_CONNECTOR, usableAtlassianCeiling);
}

export async function getAtlassianJsmApp(origin: string): Promise<AtlassianApp | null> {
  return readApp(origin, ATLASSIAN_JSM_CONNECTOR, usableAtlassianJsmCeiling);
}

export async function getAtlassianConfluenceApp(origin: string): Promise<AtlassianApp | null> {
  return readApp(origin, ATLASSIAN_CONFLUENCE_CONNECTOR, usableAtlassianConfluenceCeiling);
}

export async function getAtlassianBitbucketApp(origin: string): Promise<AtlassianApp | null> {
  return readApp(origin, ATLASSIAN_BITBUCKET_CONNECTOR, usableAtlassianBitbucketCeiling);
}

export async function getAtlassianAdminApp(origin: string): Promise<AtlassianApp | null> {
  return readApp(origin, ATLASSIAN_ADMIN_CONNECTOR, usableAtlassianAdminCeiling);
}

async function readApp(
  origin: string,
  connector: string,
  usableCeiling: (stored: string | null) => string[]
): Promise<AtlassianApp | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the {connector} registration cannot be read; no {connector} flow can start',
      { component: 'connectors/atlassian', connector }
    );
    return null;
  }

  const configResult = await readConnectorConfigCached(connector, keyResult.val);
  if (!configResult.ok) {
    logger.error(
      'the {connector} connector config could not be read; no {connector} flow can start',
      {
        component: 'connectors/atlassian',
        connector,
      }
    );
    return null;
  }
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const clientId = config.settings.clientId;
  const clientSecret = config.secrets.clientSecret;
  if (typeof clientId !== 'string' || !clientId || !clientSecret) {
    logger.warn(
      'the {connector} connector is switched on but its config lacks a client id or client secret; no {connector} flow can start',
      { component: 'connectors/atlassian', connector }
    );
    return null;
  }

  // why: settings saved before the granular migration, or before the app
  // split, hold scopes this connector's catalog does not know. They degrade
  // to the connector's default set until an admin saves again.
  const scopes = usableCeiling(
    typeof config.settings.scopes === 'string' ? config.settings.scopes : null
  ).join(' ');
  const redirectUri =
    typeof config.settings.redirectUri === 'string' && config.settings.redirectUri
      ? config.settings.redirectUri
      : `${origin}/api/oauth/callback`;

  return { clientId, clientSecret, scopes, redirectUri };
}
