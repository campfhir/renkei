import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';

/**
 * why: kept apart from the rest of the repository so the two grow without
 * colliding; index.ts joins them.
 */
export interface AgentRunOwnershipStore {
  /**
   * invariant: true only when the run exists and its owner is `ownerSubject`; a
   * malformed id is refused.
   */
  isOwnedBy(runId: string, ownerSubject: string): Promise<boolean>;
}

export function postgresAgentRunOwnership(db: () => Kysely<DB>): AgentRunOwnershipStore {
  return {
    async isOwnedBy(runId, ownerSubject) {
      const row = await db()
        .selectFrom('agent_runs')
        .select('id')
        .where('id', '=', runId)
        .where('owner_subject', '=', ownerSubject)
        .executeTakeFirst();
      return row !== undefined;
    },
  };
}
