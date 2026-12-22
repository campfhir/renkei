import { Kysely, sql } from 'kysely';

/**
 * Deployments, environments, pipelines and health check-ins belong to the
 * repository, not to one code space.
 *
 * A pipeline file lives in the repository and deploys what the repository
 * holds, so two people with a code space each on one repository were
 * keeping two lists of environments and two pipelines for one file, and a
 * deploy step's report reached only one of them. `ci_repositories` is the
 * repository as Renkei knows it — its host and its name, lower case, and
 * how the host's tokens name it once that is known (`repo_key`: GitHub's
 * `owner/name`; Bitbucket's repository UUID, without braces) — and the
 * four tables hang from it. A code space reaches them through its own
 * repository's name; the space itself stays its owner's.
 *
 * `ci_repository_readers` is who was seen to read a repository on its
 * host, with their own connection, and when: a space naming a repository
 * shows nothing of it to someone the host would not show it to.
 *
 * Where several spaces kept something for one repository, one is kept:
 * the list of environments saved last, each branch's pipeline saved last,
 * each environment's token that last checked in (the others stop
 * working), and every deployment. `ci_repo_keys` and
 * `ci_pipelines.repo_key` are now `ci_repositories.repo_key`. What a
 * space with no Bitbucket or GitHub repository kept goes: it had nothing
 * to deploy.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE ci_repositories (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      host VARCHAR(16) NOT NULL,
      full_name VARCHAR(255) NOT NULL,
      repo_key VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `.execute(db);
  await sql`CREATE UNIQUE INDEX idx_ci_repositories_name ON ci_repositories (host, full_name)`.execute(
    db
  );
  await sql`CREATE INDEX idx_ci_repositories_key ON ci_repositories (host, repo_key)`.execute(db);
  await sql`
    CREATE TABLE ci_repository_readers (
      repository_id UUID NOT NULL REFERENCES ci_repositories(id) ON DELETE CASCADE,
      subject VARCHAR(255) NOT NULL,
      checked_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (repository_id, subject)
    )
  `.execute(db);
  await sql`
    CREATE INDEX idx_spaces_repository ON spaces (repo_provider, LOWER(repo_full_name))
    WHERE repo_full_name IS NOT NULL
  `.execute(db);

  await sql`
    INSERT INTO ci_repositories (host, full_name)
    SELECT DISTINCT
           CASE repo_provider WHEN 'github' THEN 'github' ELSE 'bitbucket' END,
           LOWER(repo_full_name)
    FROM spaces
    WHERE repo_full_name IS NOT NULL AND repo_provider IN ('github', 'atlassian-bitbucket')
  `.execute(db);
  await sql`
    CREATE TABLE ci_space_repository AS
    SELECT s.id AS space_id, r.id AS repository_id, r.host
    FROM spaces s
    JOIN ci_repositories r
      ON r.full_name = LOWER(s.repo_full_name)
     AND r.host = CASE s.repo_provider WHEN 'github' THEN 'github' ELSE 'bitbucket' END
    WHERE s.repo_provider IN ('github', 'atlassian-bitbucket')
  `.execute(db);
  await sql`
    UPDATE ci_repositories r
    SET repo_key = known.repo_key
    FROM (
      SELECT DISTINCT ON (repository_id) repository_id, repo_key
      FROM (
        SELECT m.repository_id, k.repo_key, k.updated_at
        FROM ci_repo_keys k
        JOIN ci_space_repository m ON m.space_id = k.space_id AND m.host = k.host
        UNION ALL
        SELECT m.repository_id, p.repo_key, p.updated_at
        FROM ci_pipelines p
        JOIN ci_space_repository m ON m.space_id = p.space_id AND m.host = p.host
        WHERE p.repo_key IS NOT NULL
      ) keys
      ORDER BY repository_id, updated_at DESC, repo_key
    ) known
    WHERE known.repository_id = r.id
  `.execute(db);
  await sql`UPDATE ci_repositories SET repo_key = full_name WHERE host = 'github' AND repo_key IS NULL`.execute(
    db
  );

  for (const table of ['ci_deployments', 'ci_environments', 'ci_pipelines', 'ci_health_checkins']) {
    await sql`ALTER TABLE ${sql.table(table)} ADD COLUMN repository_id UUID REFERENCES ci_repositories(id) ON DELETE CASCADE`.execute(
      db
    );
    await sql`
      UPDATE ${sql.table(table)} t SET repository_id = m.repository_id
      FROM ci_space_repository m WHERE m.space_id = t.space_id
    `.execute(db);
    await sql`DELETE FROM ${sql.table(table)} WHERE repository_id IS NULL`.execute(db);
  }

  // One row where several spaces kept one for the same repository.
  await sql`
    DELETE FROM ci_deployments d USING ci_deployments o
    WHERE o.repository_id = d.repository_id AND o.environment = d.environment
      AND o.run_id = d.run_id AND (o.updated_at, o.id) > (d.updated_at, d.id)
  `.execute(db);
  await sql`
    DELETE FROM ci_environments e
    WHERE e.space_id <> (
      SELECT o.space_id FROM ci_environments o
      WHERE o.repository_id = e.repository_id
      ORDER BY o.updated_at DESC, o.space_id
      LIMIT 1
    )
  `.execute(db);
  await sql`
    DELETE FROM ci_pipelines p USING ci_pipelines o
    WHERE o.repository_id = p.repository_id AND o.branch = p.branch
      AND (o.updated_at, o.space_id) > (p.updated_at, p.space_id)
  `.execute(db);
  await sql`
    DELETE FROM ci_health_checkins h USING ci_health_checkins o
    WHERE o.repository_id = h.repository_id AND o.environment = h.environment
      AND (COALESCE(o.received_at, 'epoch'), o.issued_at, o.space_id)
        > (COALESCE(h.received_at, 'epoch'), h.issued_at, h.space_id)
  `.execute(db);

  // Dropping the column takes the keys and indexes built on it.
  for (const table of ['ci_deployments', 'ci_environments', 'ci_pipelines', 'ci_health_checkins']) {
    await sql`ALTER TABLE ${sql.table(table)} DROP COLUMN space_id`.execute(db);
    await sql`ALTER TABLE ${sql.table(table)} ALTER COLUMN repository_id SET NOT NULL`.execute(db);
  }
  await sql`ALTER TABLE ci_pipelines DROP COLUMN repo_key`.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_ci_deployments_repository_run
    ON ci_deployments (repository_id, environment, run_id)
  `.execute(db);
  await sql`
    CREATE INDEX idx_ci_deployments_repository_started ON ci_deployments (repository_id, started_at)
  `.execute(db);
  await sql`ALTER TABLE ci_environments ADD PRIMARY KEY (repository_id, position)`.execute(db);
  await sql`ALTER TABLE ci_pipelines ADD PRIMARY KEY (repository_id, branch)`.execute(db);
  await sql`ALTER TABLE ci_health_checkins ADD PRIMARY KEY (repository_id, environment)`.execute(
    db
  );
  await sql`DROP TABLE ci_repo_keys`.execute(db);
  await sql`DROP TABLE ci_space_repository`.execute(db);
}

/**
 * Back to a space's own: which space a repository's rows were is not
 * kept, so they go, and each space starts again with none.
 */
export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['ci_deployments', 'ci_environments', 'ci_pipelines', 'ci_health_checkins']) {
    await sql`DELETE FROM ${sql.table(table)}`.execute(db);
    await sql`ALTER TABLE ${sql.table(table)} DROP COLUMN repository_id`.execute(db);
    await sql`ALTER TABLE ${sql.table(table)} ADD COLUMN space_id UUID NOT NULL REFERENCES spaces(id) ON DELETE CASCADE`.execute(
      db
    );
  }
  await sql`ALTER TABLE ci_pipelines ADD COLUMN repo_key VARCHAR(255)`.execute(db);
  await sql`CREATE INDEX idx_ci_pipelines_repo_key ON ci_pipelines (host, repo_key)`.execute(db);
  await sql`
    CREATE UNIQUE INDEX idx_ci_deployments_run ON ci_deployments (space_id, environment, run_id)
  `.execute(db);
  await sql`
    CREATE INDEX idx_ci_deployments_space_started ON ci_deployments (space_id, started_at)
  `.execute(db);
  await sql`ALTER TABLE ci_environments ADD PRIMARY KEY (space_id, position)`.execute(db);
  await sql`ALTER TABLE ci_pipelines ADD PRIMARY KEY (space_id, branch)`.execute(db);
  await sql`ALTER TABLE ci_health_checkins ADD PRIMARY KEY (space_id, environment)`.execute(db);
  await sql`
    CREATE TABLE ci_repo_keys (
      space_id UUID PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
      host VARCHAR(16) NOT NULL,
      repo_key VARCHAR(255) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `.execute(db);
  await sql`CREATE INDEX idx_ci_repo_keys_key ON ci_repo_keys (host, repo_key)`.execute(db);
  await sql`DROP INDEX idx_spaces_repository`.execute(db);
  await sql`DROP TABLE ci_repository_readers`.execute(db);
  await sql`DROP TABLE ci_repositories`.execute(db);
}
