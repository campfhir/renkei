import { Kysely, sql } from 'kysely';

/**
 * Two more things said by role.
 *
 * A role can carry token limits of its own, for the week and the month
 * (`roles.token_limit_weekly`, `token_limit_monthly`; null is none). A
 * person's limit for a period is the highest any of their roles sets,
 * and the organization's own limit when none of them sets one; an
 * exemption or a boost given to the person still applies on top
 * (@renkei/settings' token-limits.ts).
 *
 * An organization's connector account (231) is opened to roles, not to
 * the identity provider's groups: `organization_accounts.role_ids` holds
 * the ids of the roles whose holders may use it, beside the people named
 * in `subjects`. `idp_groups` stays where it is and nothing reads it, as
 * on `agents` (286): a group names no role, so an account opened by
 * group is opened again by role.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE roles
      ADD COLUMN token_limit_weekly bigint CHECK (token_limit_weekly > 0),
      ADD COLUMN token_limit_monthly bigint CHECK (token_limit_monthly > 0)
  `.execute(db);
  await sql`
    ALTER TABLE organization_accounts ADD COLUMN role_ids text[] NOT NULL DEFAULT '{}'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE organization_accounts DROP COLUMN role_ids`.execute(db);
  await sql`
    ALTER TABLE roles DROP COLUMN token_limit_weekly, DROP COLUMN token_limit_monthly
  `.execute(db);
}
