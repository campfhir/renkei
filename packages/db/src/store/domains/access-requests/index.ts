import { defineDomain } from '../../domain';
import { postgresAccessRequests } from './postgres';

export const accessRequests = defineDomain({ postgres: postgresAccessRequests });
export type * from './types';
