/**
 * why: an organization's ManageEngine ADManager Plus servers usually live in
 * private address space that the web app's SSRF guard refuses by design, so
 * every byte to or from them travels through this process
 * (docs/admanager-connector-design.md).
 *
 * security: the web app and its MCP tools reach it over bearer-authenticated
 * HTTP (ADMANAGER_WORKER_URL on the web side).
 *
 * invariant: the env contract. ADMANAGER_WORKER_API_KEY is required:
 * comma-separated bearer keys the web app must present (rotation overlaps like
 * LOG_SHIP_API_KEY). ADMANAGER_WORKER_PORT is the listen port, default 8095.
 * DATABASE_URL is the shared Postgres, for the instance registry and
 * connections.
 *
 * vendor: the legacy /RestAPI/* endpoints (unlock, reset-password, create,
 * group membership) want a PRODUCT_NAME identifying this caller. It is the
 * organization's setting (admin → Settings → AD Manager), default 'Renkei'.
 */

import { runWorker } from '@renkei/worker-kit';
import { getOrgSettings } from '@renkei/settings';
import { createAdManagerServer } from './server';
import { logger, attachPersistentLogging } from './logger';

void runWorker({
  name: 'worker-admanager',
  envPrefix: 'ADMANAGER_WORKER',
  defaultPort: 8095,
  logger,
  attachPersistentLogging,
  createServer: ({ apiKeys }) =>
    createAdManagerServer({
      apiKeys,
      legacyProductName: async () => {
        const settings = await getOrgSettings();
        return settings.ok ? settings.val.admanagerProductName : undefined;
      },
    }),
});
