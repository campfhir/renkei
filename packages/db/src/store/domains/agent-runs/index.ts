import { defineDomain } from '../../domain';
import { postgresAgentRunOwnership } from './ownership';
import { postgresAgentRuns } from './postgres';

export const agentRuns = defineDomain({
  postgres: (db) => ({ ...postgresAgentRuns(db), ...postgresAgentRunOwnership(db) }),
});
export type * from './types';
export type { AgentRunOwnershipStore } from './ownership';
