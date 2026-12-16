/**
 * security: an organization's Mirth Connect (NextGen Connect 4.5.2) servers
 * usually live in private address space that the web app's SSRF guard
 * refuses by design, so every byte to or from them travels through this
 * process: the login, the session, and every REST call
 * (docs/mirth-connector-design.md). The web app and its MCP tools reach it
 * over bearer-authenticated HTTP (MIRTH_WORKER_URL on the web side).
 *
 * invariant: MIRTH_WORKER_API_KEY is required: comma-separated bearer keys
 * the web app must present, so a rotation can overlap (as
 * LOG_SHIP_API_KEY). MIRTH_WORKER_PORT is the listen port. DATABASE_URL is
 * the shared Postgres, for the instance registry and connections.
 */

import { runWorker } from '@renkei/worker-kit';
import { createMirthServer } from './server';
import { logger, attachPersistentLogging } from './logger';

void runWorker({
  name: 'worker-mirth',
  envPrefix: 'MIRTH_WORKER',
  defaultPort: 8093,
  logger,
  attachPersistentLogging,
  createServer: ({ apiKeys }) => createMirthServer({ apiKeys }),
});
