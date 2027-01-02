import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { SignInLogoStore, SignInLogoTheme } from './types';

const theme = (value: string): SignInLogoTheme => (value === 'dark' ? 'dark' : 'light');

export function postgresSignInLogos(db: () => Kysely<DB>): SignInLogoStore {
  return {
    async list() {
      const rows = await db()
        .selectFrom('sign_in_logos')
        .select(['theme', 'content_type', 'updated_at'])
        .orderBy('theme', 'desc')
        .execute();
      return rows.map((row) => ({
        theme: theme(row.theme),
        contentType: row.content_type,
        updatedAt: row.updated_at,
      }));
    },
    async get(wanted) {
      const row = await db()
        .selectFrom('sign_in_logos')
        .select(['theme', 'content_type', 'data', 'updated_at'])
        .where('theme', '=', wanted)
        .executeTakeFirst();
      if (!row) return null;
      return {
        theme: theme(row.theme),
        contentType: row.content_type,
        data: row.data,
        updatedAt: row.updated_at,
      };
    },
    async set(logo) {
      const values = {
        content_type: logo.contentType,
        data: logo.data,
        updated_at: logo.updatedAt,
      };
      await db()
        .insertInto('sign_in_logos')
        .values({ theme: logo.theme, ...values })
        .onConflict((conflict) => conflict.column('theme').doUpdateSet(values))
        .execute();
    },
    async remove(wanted) {
      const removed = await db()
        .deleteFrom('sign_in_logos')
        .where('theme', '=', wanted)
        .returning('theme')
        .executeTakeFirst();
      return removed !== undefined;
    },
  };
}
