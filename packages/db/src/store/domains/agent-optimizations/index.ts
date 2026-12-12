import { defineDomain } from '../../domain';
import { postgresAgentOptimizations } from './postgres';

export const agentOptimizations = defineDomain({ postgres: postgresAgentOptimizations });
export type * from './types';
