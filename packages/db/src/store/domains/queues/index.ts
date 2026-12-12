import { defineDomain } from '../../domain';
import { postgresQueues } from './postgres';

export const queues = defineDomain({ postgres: postgresQueues });
export type * from './types';
