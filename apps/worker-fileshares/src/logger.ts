import { createWorkerLogger } from '@renkei/worker-kit/logger';
import packageJson from '../package.json';

/** why: its own file so Jest can swap it for test-support/logger-mock.ts. */
export const { logger, attachPersistentLogging } = createWorkerLogger({
  component: 'worker-fileshares',
  applicationName: packageJson.name,
  applicationVersion: packageJson.version,
});
