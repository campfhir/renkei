import { defineDomain } from '../../domain';
import { postgresMcpServers } from './postgres';

export const mcpServers = defineDomain({ postgres: postgresMcpServers });
export type * from './types';
