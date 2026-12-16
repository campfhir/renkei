/**
 * why: file-share I/O is heavy and slow against servers that cannot defend
 * themselves, so every SMB/SFTP session runs here, isolated, instead of
 * inside web request handlers (docs/fileshares-connector-design.md). The
 * web app and its MCP tools call this process over bearer-authenticated
 * HTTP (FILESHARES_WORKER_URL on the web side).
 *
 * invariant: FILESHARES_WORKER_API_KEY is required: comma-separated bearer
 * keys the web app must present, so a rotation can overlap (as
 * LOG_SHIP_API_KEY). FILESHARES_WORKER_PORT is the listen port.
 * DATABASE_URL is the shared Postgres, for ACL and settings.
 */

import { runWorker } from '@renkei/worker-kit';
import { createFileshareServer } from './server';
import { logger, attachPersistentLogging } from './logger';

void runWorker({
  name: 'worker-fileshares',
  envPrefix: 'FILESHARES_WORKER',
  defaultPort: 8090,
  logger,
  attachPersistentLogging,
  createServer: ({ apiKeys }) => createFileshareServer({ apiKeys }),
});
