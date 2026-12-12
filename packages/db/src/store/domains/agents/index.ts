import { defineDomain } from '../../domain';
import { postgresAgents } from './postgres';

export const agents = defineDomain({ postgres: postgresAgents });
export type * from './types';
