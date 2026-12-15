import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { askFromRow, memberFromRow, spaceAgentFromRow } from './record';
import type { ChatAgentStore } from './types';

export function postgresChatAgents(db: () => Kysely<DB>): ChatAgentStore {
  return {
    async recordAsk(ask) {
      await db()
        .insertInto('chat_agent_asks')
        .values({
          run_id: ask.runId,
          chat_id: ask.chatId,
          tool_use_id: ask.toolUseId,
          agent_id: ask.agentId,
          asked_by: ask.askedBy,
          asked_by_run_id: ask.askedByRunId ?? null,
        })
        .execute();
    },
    async listAsks(chatId) {
      const rows = await db()
        .selectFrom('chat_agent_asks')
        .selectAll()
        .where('chat_id', '=', chatId)
        .orderBy('created_at')
        .orderBy('run_id')
        .execute();
      return rows.map(askFromRow);
    },
    async findAskByRun(runId) {
      const row = await db()
        .selectFrom('chat_agent_asks')
        .selectAll()
        .where('run_id', '=', runId)
        .executeTakeFirst();
      return row ? askFromRow(row) : null;
    },
    async findAskByCall(chatId, toolUseId) {
      const row = await db()
        .selectFrom('chat_agent_asks')
        .selectAll()
        .where('chat_id', '=', chatId)
        .where('tool_use_id', '=', toolUseId)
        .executeTakeFirst();
      return row ? askFromRow(row) : null;
    },
    async listHandoffs(askedByRunId) {
      const rows = await db()
        .selectFrom('chat_agent_asks')
        .selectAll()
        .where('asked_by_run_id', '=', askedByRunId)
        .orderBy('created_at')
        .orderBy('run_id')
        .execute();
      return rows.map(askFromRow);
    },
    async listMembers(chatId) {
      const rows = await db()
        .selectFrom('chat_members')
        .selectAll()
        .where('chat_id', '=', chatId)
        .orderBy('created_at')
        .orderBy('agent_id')
        .execute();
      return rows.map(memberFromRow);
    },
    async addMember(chatId, agentId, addedBy) {
      const inserted = await db()
        .insertInto('chat_members')
        .values({ chat_id: chatId, agent_id: agentId, added_by: addedBy })
        .onConflict((oc) => oc.columns(['chat_id', 'agent_id']).doNothing())
        .returning('agent_id')
        .executeTakeFirst();
      return inserted !== undefined;
    },
    async removeMember(chatId, agentId) {
      const result = await db()
        .deleteFrom('chat_members')
        .where('chat_id', '=', chatId)
        .where('agent_id', '=', agentId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listSpaceAgents(spaceId) {
      const rows = await db()
        .selectFrom('space_agents')
        .selectAll()
        .where('space_id', '=', spaceId)
        .orderBy('created_at')
        .orderBy('agent_id')
        .execute();
      return rows.map(spaceAgentFromRow);
    },
    async addSpaceAgent(spaceId, agentId, addedBy) {
      const inserted = await db()
        .insertInto('space_agents')
        .values({ space_id: spaceId, agent_id: agentId, added_by: addedBy })
        .onConflict((oc) => oc.columns(['space_id', 'agent_id']).doNothing())
        .returning('agent_id')
        .executeTakeFirst();
      return inserted !== undefined;
    },
    async findSpaceAgent(spaceId, agentId) {
      const row = await db()
        .selectFrom('space_agents')
        .selectAll()
        .where('space_id', '=', spaceId)
        .where('agent_id', '=', agentId)
        .executeTakeFirst();
      return row ? spaceAgentFromRow(row) : null;
    },
    async setSpaceAgentGrants(spaceId, agentId, grants) {
      const result = await db()
        .updateTable('space_agents')
        .set({ may_write: grants.mayWrite, may_use_git: grants.mayUseGit })
        .where('space_id', '=', spaceId)
        .where('agent_id', '=', agentId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async removeSpaceAgent(spaceId, agentId) {
      const result = await db()
        .deleteFrom('space_agents')
        .where('space_id', '=', spaceId)
        .where('agent_id', '=', agentId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
  };
}
