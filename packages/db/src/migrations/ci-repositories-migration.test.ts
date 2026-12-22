/**
 * Migration 255 on rows from before it: what several code spaces kept
 * for one repository becomes the repository's, once. Only the database
 * can show this, so it runs here on the package's own connection: a test
 * database taken back to before the migration, filled, and migrated again.
 */

import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import { createTestDatabase, type TestDatabase } from '../testing/database';
import { databaseUrl } from '../testing/template';
import { down, up } from './255-ci-repositories';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANN = id(1);
const BOB = id(2);
const CAT = id(3);
const LOCAL = id(4);
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

describe('migration 255: deployments, environments and pipelines move to the repository', () => {
  let database: TestDatabase;
  let pool: Pool;
  let db: Kysely<unknown>;

  beforeAll(async () => {
    database = await createTestDatabase({ register: false });
    pool = new Pool({ connectionString: databaseUrl(database.name), max: 2 });
    db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
    await down(db);

    const space = (spaceId: string, provider: string | null, fullName: string | null) =>
      sql`
        INSERT INTO spaces (id, owner_subject, kind, name, repo_provider, repo_full_name, repo_branch)
        VALUES (${spaceId}, 'someone', 'code', ${spaceId}, ${provider}, ${fullName}, 'main')
      `.execute(db);
    // Ann and Bob each have a space on one GitHub repository, typed differently.
    await space(ANN, 'github', 'Acme/Portal');
    await space(BOB, 'github', 'acme/portal');
    await space(CAT, 'atlassian-bitbucket', 'acme/billing');
    await space(LOCAL, null, null);

    const environment = (spaceId: string, position: number, name: string, minute: number) =>
      sql`
        INSERT INTO ci_environments (space_id, position, name, production, branches, updated_by, updated_at)
        VALUES (${spaceId}, ${position}, ${name}, ${name === 'production'}, '["main"]', 'x', ${at(minute)})
      `.execute(db);
    await environment(ANN, 0, 'production', 10);
    await environment(BOB, 0, 'production', 20);
    await environment(BOB, 1, 'staging', 20);
    await environment(LOCAL, 0, 'production', 5);

    const pipeline = (
      spaceId: string,
      branch: string,
      by: string,
      minute: number,
      key: string | null
    ) =>
      sql`
        INSERT INTO ci_pipelines (space_id, branch, host, spec, repo_key, updated_by, updated_at)
        VALUES (${spaceId}, ${branch}, ${spaceId === CAT ? 'bitbucket' : 'github'}, '{}', ${key}, ${by}, ${at(minute)})
      `.execute(db);
    await pipeline(ANN, 'main', 'ann', 30, null);
    await pipeline(BOB, 'main', 'bob', 20, null);
    await pipeline(BOB, 'develop', 'bob', 20, null);
    await pipeline(CAT, 'main', 'cat', 20, 'aaaa-uuid');

    const deployment = (spaceId: string, run: string, status: string, minute: number) =>
      sql`
        INSERT INTO ci_deployments (space_id, environment, status, commit_sha, run_id, started_at, updated_at)
        VALUES (${spaceId}, 'production', ${status}, 'c0ffee1', ${run}, ${at(minute)}, ${at(minute)})
      `.execute(db);
    await deployment(ANN, 'github:1', 'succeeded', 10);
    await deployment(BOB, 'github:2', 'failed', 20);
    // One run both spaces heard of: the later word is kept.
    await deployment(ANN, 'github:3', 'started', 30);
    await deployment(BOB, 'github:3', 'succeeded', 31);

    const health = (spaceId: string, hash: string, received: number | null) =>
      sql`
        INSERT INTO ci_health_checkins
          (space_id, environment, token_hash, token_hint, issued_by, issued_at, status, received_at)
        VALUES (${spaceId}, 'production', ${hash.repeat(64)}, ${hash.repeat(4)}, 'x', ${at(1)},
                ${received === null ? null : 'healthy'}, ${received === null ? null : at(received)})
      `.execute(db);
    await health(ANN, 'a', 40);
    await health(BOB, 'b', null);

    await sql`INSERT INTO ci_repo_keys (space_id, host, repo_key) VALUES (${CAT}, 'bitbucket', 'bbbb-uuid')`.execute(
      db
    );
    await sql`UPDATE ci_repo_keys SET updated_at = ${at(50)}`.execute(db);

    await up(db);
  });

  afterAll(async () => {
    await db.destroy();
    await database.dispose();
  });

  it('makes one repository of two spaces’ names, and knows how the host’s tokens name each', async () => {
    const store = database.store.ciRepositories;
    const portal = await store.find('github', 'acme/portal');
    const billing = await store.find('bitbucket', 'acme/billing');
    expect(portal?.repoKey).toBe('acme/portal');
    // The key recorded last, of the pipeline's and the report step's.
    expect(billing?.repoKey).toBe('bbbb-uuid');
    expect(await store.find('github', 'Acme/Portal')).toBeNull();
  });

  it('keeps the list of environments saved last, whole', async () => {
    const portal = await database.store.ciRepositories.find('github', 'acme/portal');
    const list = await database.store.ciEnvironments.list(portal?.id ?? '');
    expect(list.map((e) => e.name)).toEqual(['production', 'staging']);
  });

  it('keeps each branch’s pipeline saved last', async () => {
    const portal = await database.store.ciRepositories.find('github', 'acme/portal');
    const pipelines = await database.store.ciPipelines.listForRepository(portal?.id ?? '');
    expect(pipelines.map((p) => [p.branch, p.updatedBy])).toEqual([
      ['develop', 'bob'],
      ['main', 'ann'],
    ]);
  });

  it('keeps every deployment, and one row for a run both spaces had', async () => {
    const portal = await database.store.ciRepositories.find('github', 'acme/portal');
    const rows = await database.store.ciDeployments.recent([portal?.id ?? ''], 10);
    expect(rows.map((d) => [d.runId, d.status])).toEqual([
      ['github:3', 'succeeded'],
      ['github:2', 'failed'],
      ['github:1', 'succeeded'],
    ]);
  });

  it('keeps the health token that last checked in', async () => {
    const portal = await database.store.ciRepositories.find('github', 'acme/portal');
    const health = await database.store.ciHealth.listForRepository(portal?.id ?? '');
    expect(health.map((h) => h.tokenHint)).toEqual(['aaaa']);
  });

  it('drops what a space with no repository kept', async () => {
    const count = await sql<{ n: string }>`SELECT COUNT(*) AS n FROM ci_environments`.execute(db);
    expect(Number(count.rows[0]?.n)).toBe(2);
  });
});
