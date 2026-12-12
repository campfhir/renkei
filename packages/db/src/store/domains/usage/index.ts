import { defineDomain } from '../../domain';
import { postgresUsage } from './postgres';

export const usage = defineDomain({ postgres: postgresUsage });
export type * from './types';
