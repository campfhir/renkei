import { Kysely, sql } from 'kysely';

/**
 * Projects become spaces.
 *
 * What was a chat project (and, with `kind = 'code'`, a code project) is
 * a space from here on, in the schema as in the app: "project" is about
 * to mean a plan with milestones and deliverables, and one word cannot
 * hold both.
 *
 *   - Tables: `chat_projects` → `spaces`, `chat_project_memories` →
 *     `space_memories`, `chat_project_agents` → `space_agents`,
 *     `code_project_templates` → `code_space_templates`.
 *   - Every `project_id` that points at one becomes `space_id`.
 *   - Their indexes and constraints are renamed to match, so a name in an
 *     error or an ON CONFLICT reads as the table it is on.
 *   - The resource kind `chat_project` (grants, resource keys, an
 *     artifact's or upload's key) becomes `space`.
 *   - Names people's settings hold: the tool names
 *     (`project_memory_*`, `renkei_list_projects`, …), the `project` list
 *     of a person's tool permissions, the `codeProjectTools` preference,
 *     the address in a notification already sent, and the two tours
 *     (`projects`, `project`) a person has already seen.
 *
 * Left as they were, on purpose: a sandbox's kind `project`, its route
 * keys `code-project:<id>` and `chat-project:<id>` and scratch scope
 * `project:<id>` (a checkout on a worker's disk is filed under them), and the audit trail's
 * `code_project` / `code.project.*` (append-only; a rename would split
 * one history in two).
 */

/** The tours of the Spaces list and of one space, by the id their progress is kept under. */
const TOURS: readonly (readonly [string, string])[] = [
  ['projects', 'spaces'],
  ['project', 'space'],
];

async function renameTours(
  db: Kysely<unknown>,
  tours: readonly (readonly [string, string])[]
): Promise<void> {
  for (const [from, to] of tours) {
    await sql`
      DELETE FROM coach_mark_progress stale
      USING coach_mark_progress moved
      WHERE stale.tour_id = ${to} AND moved.tour_id = ${from} AND stale.subject = moved.subject
    `.execute(db);
    await sql`UPDATE coach_mark_progress SET tour_id = ${to} WHERE tour_id = ${from}`.execute(db);
  }
}

const TABLES: readonly (readonly [string, string])[] = [
  ['chat_projects', 'spaces'],
  ['chat_project_memories', 'space_memories'],
  ['chat_project_agents', 'space_agents'],
  ['code_project_templates', 'code_space_templates'],
];

/** Tables whose `project_id` names a space, by their names after the table renames. */
const COLUMN_TABLES: readonly string[] = [
  'artifact_bulk_jobs',
  'artifact_references',
  'space_agents',
  'space_memories',
  'chats',
  'ci_assistant_jobs',
  'ci_deployments',
  'ci_environments',
  'ci_health_checkins',
  'ci_pipelines',
  'ci_repo_keys',
  'code_machines',
  'pr_subscriptions',
  'uploads',
];

/** Columns holding a resource kind, with the CHECK that lists the kinds (if any). */
const KIND_COLUMNS: readonly {
  table: string;
  column: string;
  check: string | null;
  rest: readonly string[];
}[] = [
  {
    table: 'resource_access_grants',
    column: 'resource_kind',
    check: 'resource_access_grants_kind',
    rest: ['chat', 'prompt_library', 'artifact'],
  },
  {
    table: 'resource_keys',
    column: 'resource_kind',
    check: 'resource_keys_kind',
    rest: ['chat', 'prompt_library', 'artifact', 'organization'],
  },
  {
    table: 'artifacts',
    column: 'key_kind',
    check: 'artifacts_key_kind',
    rest: ['artifact', 'chat'],
  },
  { table: 'uploads', column: 'key_kind', check: null, rest: [] },
];

/** Tool names, old to new, in the order that keeps a longer name from being cut by a shorter one. */
const TOOL_NAMES: readonly (readonly [string, string])[] = [
  ['renkei_create_chat_project', 'renkei_create_space'],
  ['renkei_create_code_project', 'renkei_create_code_space'],
  ['renkei_list_projects', 'renkei_list_spaces'],
  ['project_memory_remember', 'space_memory_remember'],
  ['project_memory_forget', 'space_memory_forget'],
  ['project_memory_list', 'space_memory_list'],
];

/** JSON columns that hold tool names, by their names after the table renames. */
const TOOL_JSON: readonly (readonly [string, string])[] = [
  ['agents', 'tools'],
  ['agents', 'blocked_tools'],
  ['chats', 'tool_config'],
  ['chats', 'tool_permissions'],
  ['spaces', 'tool_config'],
  ['spaces', 'tool_permissions'],
  ['mcp_user_tool_lists', 'tools'],
  ['user_preferences', 'value'],
];

/** Constraints named after the old tables and column: table (as renamed), old name, new name. */
const CONSTRAINTS: readonly (readonly [string, string, string])[] = [
  ['spaces', 'chat_projects_pkey', 'spaces_pkey'],
  ['spaces', 'chat_projects_llm_model_id_fkey', 'spaces_llm_model_id_fkey'],
  ['space_memories', 'chat_project_memories_pkey', 'space_memories_pkey'],
  ['space_memories', 'chat_project_memories_chat_id_fkey', 'space_memories_chat_id_fkey'],
  ['space_memories', 'chat_project_memories_project_id_fkey', 'space_memories_space_id_fkey'],
  ['space_agents', 'chat_project_agents_pkey', 'space_agents_pkey'],
  ['space_agents', 'chat_project_agents_agent_id_fkey', 'space_agents_agent_id_fkey'],
  ['space_agents', 'chat_project_agents_project_id_fkey', 'space_agents_space_id_fkey'],
  ['code_space_templates', 'code_project_templates_pkey', 'code_space_templates_pkey'],
  [
    'artifact_references',
    'artifact_references_project_id_fkey',
    'artifact_references_space_id_fkey',
  ],
  ['chats', 'chats_project_id_fkey', 'chats_space_id_fkey'],
  ['ci_deployments', 'ci_deployments_project_id_fkey', 'ci_deployments_space_id_fkey'],
  ['ci_environments', 'ci_environments_project_id_fkey', 'ci_environments_space_id_fkey'],
  ['ci_health_checkins', 'ci_health_checkins_project_id_fkey', 'ci_health_checkins_space_id_fkey'],
  ['ci_pipelines', 'ci_pipelines_project_id_fkey', 'ci_pipelines_space_id_fkey'],
  ['ci_repo_keys', 'ci_repo_keys_project_id_fkey', 'ci_repo_keys_space_id_fkey'],
  ['code_machines', 'code_machines_project_id_fkey', 'code_machines_space_id_fkey'],
  ['code_machines', 'code_machines_project_subject_key', 'code_machines_space_subject_key'],
  ['pr_subscriptions', 'pr_subscriptions_project_id_fkey', 'pr_subscriptions_space_id_fkey'],
];

/** Indexes that no constraint owns: old name, new name. */
const INDEXES: readonly (readonly [string, string])[] = [
  ['idx_chat_projects_kind', 'idx_spaces_kind'],
  ['idx_chat_projects_owner', 'idx_spaces_owner'],
  ['chat_project_memories_summary', 'space_memories_summary'],
  ['idx_chat_project_memories_project', 'idx_space_memories_space'],
  ['idx_chat_project_agents_agent', 'idx_space_agents_agent'],
  ['idx_code_project_templates_name', 'idx_code_space_templates_name'],
  ['idx_artifact_references_project', 'idx_artifact_references_space'],
  ['idx_chats_project', 'idx_chats_space'],
  ['idx_ci_deployments_project_started', 'idx_ci_deployments_space_started'],
];

async function renameValues(db: Kysely<unknown>, from: string, to: string): Promise<void> {
  for (const { table, column, check, rest } of KIND_COLUMNS) {
    if (check) {
      await sql`ALTER TABLE ${sql.table(table)} DROP CONSTRAINT ${sql.ref(check)}`.execute(db);
    }
    await sql`
      UPDATE ${sql.table(table)} SET ${sql.ref(column)} = ${to} WHERE ${sql.ref(column)} = ${from}
    `.execute(db);
    if (check) {
      const kinds = sql.join([...rest, to].map((kind) => sql.lit(kind)));
      await sql`
        ALTER TABLE ${sql.table(table)}
          ADD CONSTRAINT ${sql.ref(check)} CHECK (${sql.ref(column)} IN (${kinds}))
      `.execute(db);
    }
  }
}

async function renameToolNames(
  db: Kysely<unknown>,
  names: readonly (readonly [string, string])[],
  spacesTable: string
): Promise<void> {
  for (const [table, column] of TOOL_JSON) {
    const target = table === 'spaces' ? spacesTable : table;
    for (const [from, to] of names) {
      // A tool's name is a whole JSON string (or a key), so the quotes bound it.
      await sql`
        UPDATE ${sql.table(target)}
        SET ${sql.ref(column)} = replace(${sql.ref(column)}::text, ${`"${from}"`}, ${`"${to}"`})::jsonb
        WHERE ${sql.ref(column)}::text LIKE ${`%"${from}"%`}
      `.execute(db);
    }
  }
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const [from, to] of TABLES) {
    await sql`ALTER TABLE ${sql.table(from)} RENAME TO ${sql.table(to)}`.execute(db);
  }
  for (const table of COLUMN_TABLES) {
    await sql`ALTER TABLE ${sql.table(table)} RENAME COLUMN project_id TO space_id`.execute(db);
  }
  for (const [table, from, to] of CONSTRAINTS) {
    await sql`ALTER TABLE ${sql.table(table)} RENAME CONSTRAINT ${sql.ref(from)} TO ${sql.ref(to)}`.execute(
      db
    );
  }
  for (const [from, to] of INDEXES) {
    await sql`ALTER INDEX ${sql.ref(from)} RENAME TO ${sql.ref(to)}`.execute(db);
  }
  await renameValues(db, 'chat_project', 'space');
  await renameToolNames(db, TOOL_NAMES, 'spaces');

  // A person's tool permissions keep one list per kind of chat: chat, project, code.
  await sql`
    UPDATE user_preferences
    SET value = (value - 'project') || jsonb_build_object('space', value -> 'project')
    WHERE key = 'chatToolPermissions' AND value ? 'project'
  `.execute(db);
  await sql`
    DELETE FROM user_preferences stale
    USING user_preferences moved
    WHERE stale.key = 'codeSpaceTools' AND moved.key = 'codeProjectTools'
      AND stale.subject = moved.subject
  `.execute(db);
  await sql`UPDATE user_preferences SET key = 'codeSpaceTools' WHERE key = 'codeProjectTools'`.execute(
    db
  );
  await sql`
    UPDATE agent_notifications
    SET ref_url = replace(ref_url, '/chat/projects', '/spaces')
    WHERE ref_url LIKE '%/chat/projects%'
  `.execute(db);
  await renameTours(db, TOURS);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await renameTours(
    db,
    TOURS.map(([from, to]) => [to, from] as const)
  );
  await sql`
    UPDATE agent_notifications
    SET ref_url = replace(ref_url, '/spaces', '/chat/projects')
    WHERE ref_url LIKE '/spaces%'
  `.execute(db);
  await sql`UPDATE user_preferences SET key = 'codeProjectTools' WHERE key = 'codeSpaceTools'`.execute(
    db
  );
  await sql`
    UPDATE user_preferences
    SET value = (value - 'space') || jsonb_build_object('project', value -> 'space')
    WHERE key = 'chatToolPermissions' AND value ? 'space'
  `.execute(db);
  await renameToolNames(
    db,
    TOOL_NAMES.map(([from, to]) => [to, from] as const),
    'spaces'
  );
  await renameValues(db, 'space', 'chat_project');
  for (const [from, to] of INDEXES) {
    await sql`ALTER INDEX ${sql.ref(to)} RENAME TO ${sql.ref(from)}`.execute(db);
  }
  for (const [table, from, to] of CONSTRAINTS) {
    await sql`ALTER TABLE ${sql.table(table)} RENAME CONSTRAINT ${sql.ref(to)} TO ${sql.ref(from)}`.execute(
      db
    );
  }
  for (const table of COLUMN_TABLES) {
    await sql`ALTER TABLE ${sql.table(table)} RENAME COLUMN space_id TO project_id`.execute(db);
  }
  for (const [from, to] of [...TABLES].reverse()) {
    await sql`ALTER TABLE ${sql.table(to)} RENAME TO ${sql.table(from)}`.execute(db);
  }
}
