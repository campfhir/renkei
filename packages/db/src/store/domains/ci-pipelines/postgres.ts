import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ciPipelineFromRow } from './record';
import type { CiPipelineStore } from './types';

export function postgresCiPipelines(db: () => Kysely<DB>): CiPipelineStore {
  return {
    async get(spaceId, branch) {
      const row = await db()
        .selectFrom('ci_pipelines')
        .selectAll()
        .where('space_id', '=', spaceId)
        .where('branch', '=', branch)
        .executeTakeFirst();
      return row ? ciPipelineFromRow(row) : null;
    },
    async listForSpace(spaceId) {
      const rows = await db()
        .selectFrom('ci_pipelines')
        .selectAll()
        .where('space_id', '=', spaceId)
        .orderBy('branch')
        .execute();
      return rows.map(ciPipelineFromRow);
    },
    async findByRepoKey(host, repoKey) {
      const rows = await db()
        .selectFrom('ci_pipelines')
        .selectAll()
        .where('host', '=', host)
        .where('repo_key', '=', repoKey)
        .orderBy('updated_at', 'desc')
        .orderBy('space_id')
        .orderBy('branch')
        .execute();
      return rows.map(ciPipelineFromRow);
    },
    async setRepoKey(spaceId, repoKey) {
      const result = await db()
        .updateTable('ci_pipelines')
        .set({ repo_key: repoKey })
        .where('space_id', '=', spaceId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async save(spaceId, branch, input) {
      const spec = JSON.stringify(input.spec ?? null);
      await db()
        .insertInto('ci_pipelines')
        .values({
          space_id: spaceId,
          branch,
          host: input.host,
          spec,
          updated_by: input.updatedBy,
        })
        .onConflict((oc) =>
          oc.columns(['space_id', 'branch']).doUpdateSet({
            host: input.host,
            spec,
            updated_by: input.updatedBy,
            updated_at: sql`NOW()`,
          })
        )
        .execute();
    },
    async markWritten(spaceId, branch, input) {
      const result = await db()
        .updateTable('ci_pipelines')
        .set({
          written_text: input.text,
          written_at: sql`NOW()`,
          pull_request_url: input.pullRequestUrl,
        })
        .where('space_id', '=', spaceId)
        .where('branch', '=', branch)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
  };
}
