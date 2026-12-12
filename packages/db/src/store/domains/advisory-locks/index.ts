import { defineDomain } from '../../domain';
import { postgresAdvisoryLocks } from './postgres';

export const advisoryLocks = defineDomain({ postgres: postgresAdvisoryLocks });
export type * from './types';
