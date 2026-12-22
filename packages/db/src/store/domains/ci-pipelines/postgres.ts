import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ciPipelineFromRow } from './record';
import type { CiPipelineStore } from './types';

export function postgresCiPipelines(db: () => Kysely<DB>): CiPipelineStore {
  return {
    async get(repositoryId, branch) {
      const row = await db()
        .selectFrom('ci_pipelines')
        .selectAll()
        .where('repository_id', '=', repositoryId)
        .where('branch', '=', branch)
        .executeTakeFirst();
      return row ? ciPipelineFromRow(row) : null;
    },
    async listForRepository(repositoryId) {
      const rows = await db()
        .selectFrom('ci_pipelines')
        .selectAll()
        .where('repository_id', '=', repositoryId)
        .orderBy('branch')
        .execute();
      return rows.map(ciPipelineFromRow);
    },
    async save(repositoryId, branch, input) {
      const spec = JSON.stringify(input.spec ?? null);
      await db()
        .insertInto('ci_pipelines')
        .values({
          repository_id: repositoryId,
          branch,
          host: input.host,
          spec,
          updated_by: input.updatedBy,
        })
        .onConflict((oc) =>
          oc.columns(['repository_id', 'branch']).doUpdateSet({
            host: input.host,
            spec,
            updated_by: input.updatedBy,
            updated_at: sql`NOW()`,
          })
        )
        .execute();
    },
    async markWritten(repositoryId, branch, input) {
      const result = await db()
        .updateTable('ci_pipelines')
        .set({
          written_text: input.text,
          written_at: sql`NOW()`,
          pull_request_url: input.pullRequestUrl,
        })
        .where('repository_id', '=', repositoryId)
        .where('branch', '=', branch)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
  };
}
