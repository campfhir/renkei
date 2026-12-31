import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { PersonContextStore, SurveyState } from './types';

function surveyStateOf(value: string): SurveyState {
  return value === 'offered' || value === 'answered' || value === 'dismissed' ? value : 'pending';
}

export function postgresPersonContext(db: () => Kysely<DB>): PersonContextStore {
  return {
    async get(subject) {
      const row = await db()
        .selectFrom('person_contexts')
        .selectAll()
        .where('subject', '=', subject)
        .executeTakeFirst();
      if (!row) return null;
      return {
        subject: row.subject,
        content: row.content,
        version: row.version,
        condensed: row.condensed,
        condensedVersion: row.condensed_version,
        surveyState: surveyStateOf(row.survey_state),
        updatedAt: row.updated_at,
      };
    },
    async saveContent(subject, sealed) {
      const row = await db()
        .insertInto('person_contexts')
        .values({ subject, content: sealed, version: 1, survey_state: 'answered' })
        .onConflict((oc) =>
          oc.column('subject').doUpdateSet({
            content: sealed,
            version: sql<number>`person_contexts.version + 1`,
            survey_state: 'answered',
            updated_at: sql<Date>`NOW()`,
          })
        )
        .returning('version')
        .executeTakeFirstOrThrow();
      return row.version;
    },
    async saveCondensed(subject, version, sealed) {
      const result = await db()
        .updateTable('person_contexts')
        .set({ condensed: sealed, condensed_version: version })
        .where('subject', '=', subject)
        .where('version', '=', version)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async claimSurvey(subject, offerAt) {
      // One statement: the count moves and the offer is made together, so
      // two prompts sent at once cannot both be the one that makes it.
      const counts = [...offerAt];
      const row = await db()
        .insertInto('person_contexts')
        .values({
          subject,
          prompts_seen: 1,
          survey_state: counts.includes(1) ? 'offered' : 'pending',
        })
        .onConflict((oc) =>
          oc
            .column('subject')
            .doUpdateSet({
              prompts_seen: sql<number>`person_contexts.prompts_seen + 1`,
              survey_state: sql<string>`CASE
                WHEN person_contexts.survey_state IN ('pending', 'dismissed')
                 AND person_contexts.prompts_seen + 1 = ANY(${counts}::int[])
                THEN 'offered' ELSE person_contexts.survey_state END`,
            })
            .where('person_contexts.survey_state', '!=', 'answered')
        )
        .returning('survey_state')
        .executeTakeFirst();
      return row?.survey_state === 'offered';
    },
    async dismissSurvey(subject) {
      await db()
        .insertInto('person_contexts')
        .values({ subject, survey_state: 'dismissed' })
        .onConflict((oc) =>
          oc
            .column('subject')
            .doUpdateSet({ survey_state: 'dismissed' })
            .where('person_contexts.survey_state', '!=', 'answered')
        )
        .execute();
    },
  };
}
