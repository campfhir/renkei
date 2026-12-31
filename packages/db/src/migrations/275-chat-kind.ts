import { Kysely } from 'kysely';

/**
 * What a chat is for (`chats.kind`): 'chat' is every chat there was before
 * this; 'about' is the short conversation in which the model asks a person
 * about themselves and writes up what they said
 * (apps/web/lib/context/interview.ts). An 'about' chat is the person's own
 * and is kept, but it is not one of their chats: the lists a person
 * browses leave it out.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('chats')
    .addColumn('kind', 'text', (col) => col.notNull().defaultTo('chat'))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('chats').dropColumn('kind').execute();
}
