import { defineDomain } from '../../domain';
import { postgresAgentDrafts } from './postgres';

export const agentDrafts = defineDomain({ postgres: postgresAgentDrafts });
export type * from './types';
