import { defineDomain } from '../../domain';
import { postgresAgentUsage } from './postgres';

export const agentUsage = defineDomain({ postgres: postgresAgentUsage });
export type * from './types';
