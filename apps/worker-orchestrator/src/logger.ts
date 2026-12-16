import { createWorkerLogger } from '@renkei/worker-kit/logger';
import packageJson from '../package.json';

/**
 * why: its own file so jest.config.js's `^\\./logger$` mapping can swap in
 * test-support/logger-mock.ts, the way every worker does.
 */
export const { logger, attachPersistentLogging } = createWorkerLogger({
  component: 'worker-orchestrator',
  applicationName: packageJson.name,
  applicationVersion: packageJson.version,
});
