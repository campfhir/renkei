import { defineDomain } from '../../domain';
import { postgresAdminChangeQueue } from './postgres';

export const adminChangeQueue = defineDomain({ postgres: postgresAdminChangeQueue });
export type * from './types';
