import { defineDomain } from '../../domain';
import { memoryUploads } from './memory';
import { postgresUploads } from './postgres';

export const uploads = defineDomain({
  postgres: postgresUploads,
  memory: memoryUploads,
});
export type * from './types';
