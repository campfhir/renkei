/**
 * why: one module for either of the two Hyland connectors, since they share the
 * identical shape and lookup logic (RENKEI.md Decision #9). 'onbase' (Document
 * Management API) and 'onbase-admin' (Administration API) are separate Hyland
 * OAuth clients with separate `connector_configs` rows, mirroring how
 * Jira/JSM/Confluence/Bitbucket are four separate Atlassian connectors rather
 * than one.
 *
 * vendor: unlike every SaaS connector there is no vendor host or
 * Renkei-registered app. The customer runs their own OnBase API Server and
 * Hyland IdP, and registers a client for Renkei on that IdP, for each connector
 * separately. All of it is tenant configuration: the API server base URL, the
 * IdP issuer, the client id and the IdP scope name are settings; the client
 * secret (absent for a public PKCE client) is sealed with the deployment key.
 *
 * security: the web app never dials either host; apps/worker-onbase does (see
 * lib/onbase/service-client.ts). The URLs here are handed to the worker and to
 * the user's browser, never fetched from this process.
 */

import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { logger } from '@/lib/logger';

export const ONBASE_CONNECTOR = 'onbase';
export const ONBASE_ADMIN_CONNECTOR = 'onbase-admin';

export interface OnBaseApp {
  apiBaseUrl: string;
  idpIssuer: string;
  clientId: string;
  /** invariant: null for a public PKCE client. */
  clientSecret: string | null;
  /** invariant: the API-resource scope name configured on the IdP. */
  idpScopeName: string;
  allowInsecureHttp: boolean;
  redirectUri: string;
}

export function onbaseAuthorizeScopes(app: Pick<OnBaseApp, 'idpScopeName'>): string {
  // vendor: openid gives the id_token whose `sub` becomes the grant's account
  // id; offline_access gives a refresh token, so the grant outlives one
  // session.
  return `openid offline_access ${app.idpScopeName}`;
}

/**
 * invariant: null when the connector is not fully configured. `connector` is
 * `ONBASE_CONNECTOR` (default) or `ONBASE_ADMIN_CONNECTOR`.
 */
export async function getOnBaseApp(
  origin: string,
  connector: string = ONBASE_CONNECTOR
): Promise<OnBaseApp | null> {
  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'TOKEN_ENCRYPTION_KEY is missing or malformed, so the {connector} registration cannot be read; no {connector} flow can start',
      { component: 'connectors/onbase', connector }
    );
    return null;
  }

  const configResult = await readConnectorConfigCached(connector, keyResult.val);
  if (!configResult.ok) {
    logger.error(
      'the {connector} connector config could not be read; no {connector} flow can start',
      {
        component: 'connectors/onbase',
        connector,
      }
    );
    return null;
  }
  const config = configResult.val;
  if (!config || !config.enabled) return null;

  const apiBaseUrl = config.settings.apiBaseUrl;
  const idpIssuer = config.settings.idpIssuer;
  const clientId = config.settings.clientId;
  const idpScopeName = config.settings.idpScopeName;
  if (
    typeof apiBaseUrl !== 'string' ||
    !apiBaseUrl ||
    typeof idpIssuer !== 'string' ||
    !idpIssuer ||
    typeof clientId !== 'string' ||
    !clientId ||
    typeof idpScopeName !== 'string' ||
    !idpScopeName
  ) {
    logger.warn(
      'the {connector} connector is switched on but its config lacks its API base URL, IdP issuer, client id or scope name; no {connector} flow can start',
      { component: 'connectors/onbase', connector }
    );
    return null;
  }

  return {
    apiBaseUrl,
    idpIssuer,
    clientId,
    clientSecret:
      typeof config.secrets.clientSecret === 'string' && config.secrets.clientSecret
        ? config.secrets.clientSecret
        : null,
    idpScopeName,
    allowInsecureHttp: config.settings.allowInsecureHttp === true,
    redirectUri: `${origin}/api/oauth/callback`,
  };
}
