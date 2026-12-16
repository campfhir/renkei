import { createWorkerLogger } from '@renkei/worker-kit/logger';
import packageJson from '../package.json';

/**
 * This worker's identity for the shared logger (@renkei/worker-kit). Its own
 * file so Jest can swap it for test-support/logger-mock.ts.
 */
export const { logger, attachPersistentLogging } = createWorkerLogger({
  component: 'worker-fileshares',
  applicationName: packageJson.name,
  applicationVersion: packageJson.version,
});
