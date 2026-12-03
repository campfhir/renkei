import { defineDomain } from '../../domain';
import { memoryFileTransfers } from './memory';
import { postgresFileTransfers } from './postgres';

export const fileTransfers = defineDomain({
  postgres: postgresFileTransfers,
  memory: memoryFileTransfers,
});
export type * from './types';
