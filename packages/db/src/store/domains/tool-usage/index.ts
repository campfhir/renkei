import { defineDomain } from '../../domain';
import { postgresToolUsage } from './postgres';

export const toolUsage = defineDomain({ postgres: postgresToolUsage });
export type * from './types';
