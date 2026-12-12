import { Kysely, sql } from 'kysely';

/**
 * Two kinds of share, and what a shared bot does with a change.
 *
 * Until now a grant (064) was one thing: the grantee sees the agent as
 * its owner does and may edit it, for troubleshooting. Most people an
 * agent is shared with only want to ask it something, so a grant now
 * says which it is:
 *
 *   - `access` 'manage': the owner's own view, editing included. Every
 *     grant from before this is one.
 *   - `access` 'ask': the person may message the agent and add it to
 *     their chats, and sees nothing of how it is made.
 *
 * An agent works on its OWNER's accounts whoever asks it. `changes` is
 * what the owner decided about a task one of these people started that
 * would change something: 'deny' (the agent only reads for them), 'ask'
 * (the change waits for the owner; the default, and how a task started
 * by anyone but the owner has always been treated) or 'allow' (the
 * agent's own permissions apply, as if its owner had asked). It is read
 * for an 'ask' grant; a 'manage' grant keeps 'ask'.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE agent_access_grants
      ADD COLUMN access text NOT NULL DEFAULT 'manage'
        CONSTRAINT agent_access_grants_access_check CHECK (access IN ('ask', 'manage')),
      ADD COLUMN changes text NOT NULL DEFAULT 'ask'
        CONSTRAINT agent_access_grants_changes_check CHECK (changes IN ('deny', 'ask', 'allow'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agent_access_grants DROP COLUMN access, DROP COLUMN changes`.execute(db);
}
