import { defineDomain } from '../../domain';
import { postgresContentWatches } from './postgres';

export const contentWatches = defineDomain({ postgres: postgresContentWatches });
export type * from './types';
