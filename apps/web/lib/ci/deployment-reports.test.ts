/**
 * Deployment reports from pipeline steps, with tokens signed here as each
 * host signs them: a GitHub job's token (Renkei as its audience) and a
 * Bitbucket step's (its repository's UUID) are recorded for the
 * repository, for every code space on it — a start, then its outcome on
 * the same row — and everything else is refused with nothing recorded: no
 * token, a token another issuer or key signed, one for another audience
 * or repository, an environment the repository does not have. Each report
 * that changes a deployment's status is raised as a change, once, for the
 * people of the repository's spaces and their agents.
 */

jest.mock('./deployment-changes', () => ({ raiseChange: jest.fn(async () => true) }));

import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload } from 'jose';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { readReportBody, recordDeploymentReport } from './deployment-reports';
import type { KeysFor } from './oidc';
import { repositoryFor } from './repository';

const { raiseChange } = jest.requireMock<{ raiseChange: jest.Mock }>('./deployment-changes');

const ORIGIN = 'https://renkei.example';
const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';
const BITBUCKET_ISSUER =
  'https://api.bitbucket.org/2.0/workspaces/acme/pipelines-config/identity/oidc';
const NOW = new Date('2026-11-18T10:00:00.000Z');

let signing: CryptoKey;
let keysFor: KeysFor;
let asked: string[];

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  signing = pair.privateKey;
  const jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  });
  keysFor = (url) => {
    asked.push(url);
    return jwks;
  };
});

async function token(claims: JWTPayload, key: CryptoKey = signing): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

/** A branch's pipeline, as the builder keeps it: the checks and the one environment it deploys. */
const specFor = (environment: string, branch: string) => ({
  checks: [],
  environments: [{ name: environment, branch, steps: [] }],
});

/**
 * A code space's repository with dev on develop and production on main:
 * its environments, a pipeline for each branch, and the host's name for
 * it. Answers the repository's id, which the reports are recorded for.
 */
async function codeSpace(provider: string, fullName: string, repoKey: string): Promise<string> {
  const store = getDataStore();
  const host = provider === GITHUB ? 'github' : 'bitbucket';
  await store.spaces.create({
    ownerSubject: 'auth0|ada',
    name: fullName.split('/')[1],
    description: null,
    toolConfig: null,
    repo: { provider, fullName, branch: 'main' },
  });
  const { id } = await repositoryFor(host, fullName);
  await store.ciRepositories.setRepoKey(id, repoKey);
  await store.ciEnvironments.replace(
    id,
    [
      { name: 'dev', production: false, branches: ['develop'] },
      { name: 'production', production: true, branches: ['main'] },
    ],
    'auth0|ada'
  );
  await store.ciPipelines.save(id, 'main', {
    host,
    spec: specFor('production', 'main'),
    updatedBy: 'auth0|ada',
  });
  await store.ciPipelines.save(id, 'develop', {
    host,
    spec: specFor('dev', 'develop'),
    updatedBy: 'auth0|ada',
  });
  await store.ciPipelines.markWritten(id, 'main', { text: 'pipelines: {}', pullRequestUrl: null });
  return id;
}

const body = (overrides: Record<string, unknown> = {}) => ({
  environment: 'production',
  status: 'started',
  commit: 'abc1234def',
  branch: 'main',
  run: '412',
  target: 'onprem-app',
  detail: '',
  ...overrides,
});

const report = async (bearer: string | null, sent: unknown, at = NOW) =>
  recordDeploymentReport({
    authorization: bearer === null ? null : `Bearer ${bearer}`,
    body: sent,
    origin: ORIGIN,
    now: at,
    keysFor,
  });

useTestDataStore();

beforeEach(() => {
  asked = [];
  raiseChange.mockClear();
});

describe('a GitHub job’s report', () => {
  const claims = {
    iss: GITHUB_ISSUER,
    aud: ORIGIN,
    repository: 'Acme/Sync-Worker',
    ref: 'refs/heads/main',
    sha: 'f04b6e9aa1',
    run_id: '2231',
    run_attempt: '1',
    actor: 'jordan',
  };

  it('lands on the space, the token’s commit and run winning; its outcome updates the same row', async () => {
    const repositoryId = await codeSpace(GITHUB, 'acme/sync-worker', 'acme/sync-worker');
    const started = await report(await token(claims), body());
    expect(started).toMatchObject({
      ok: true,
      repositoryId,
      environment: 'production',
      status: 'started',
    });
    expect(asked).toEqual([`${GITHUB_ISSUER}/.well-known/jwks`]);
    await report(
      await token(claims),
      body({ status: 'failed', detail: 'failure' }),
      new Date('2026-11-18T10:03:00.000Z')
    );
    const rows = await getDataStore().ciDeployments.recent([repositoryId], 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      environment: 'production',
      status: 'failed',
      commitSha: 'f04b6e9aa1',
      branch: 'main',
      target: 'onprem-app',
      runId: 'github:2231.1',
      runUrl: 'https://github.com/acme/sync-worker/actions/runs/2231',
      detail: 'failure',
      actor: 'jordan',
      startedAt: NOW,
      finishedAt: new Date('2026-11-18T10:03:00.000Z'),
    });
  });

  it('is refused when asked for another audience, or signed by another key', async () => {
    await codeSpace(GITHUB, 'acme/sync-worker', 'acme/sync-worker');
    expect(await report(await token({ ...claims, aud: 'https://elsewhere.test' }), body())).toEqual(
      {
        ok: false,
        status: 401,
        error: 'The token’s aud is not one Renkei takes.',
      }
    );
    const other = await generateKeyPair('RS256');
    expect(await report(await token(claims, other.privateKey), body())).toEqual({
      ok: false,
      status: 401,
      error: 'The token’s signature does not match the host’s keys.',
    });
  });
});

describe('a report as a change', () => {
  const claims = {
    iss: GITHUB_ISSUER,
    aud: ORIGIN,
    repository: 'Acme/Sync-Worker',
    ref: 'refs/heads/main',
    sha: 'f04b6e9aa1',
    run_id: '2231',
    run_attempt: '1',
    actor: 'jordan',
  };
  const raised = () => raiseChange.mock.calls.map(([change]) => change);

  it('a start and its outcome are each raised once, as the same deployment', async () => {
    const repositoryId = await codeSpace(GITHUB, 'acme/sync-worker', 'acme/sync-worker');
    await report(await token(claims), body());
    await report(await token(claims), body({ status: 'failed', detail: 'exit code 1' }));
    const [row] = await getDataStore().ciDeployments.recent([repositoryId], 10);
    expect(raised()).toEqual([
      expect.objectContaining({
        kind: 'deployment',
        repositoryId,
        environment: 'production',
        status: 'started',
        deploymentId: row?.id,
        commit: 'f04b6e9aa1',
        branch: 'main',
        runUrl: 'https://github.com/acme/sync-worker/actions/runs/2231',
        at: NOW.toISOString(),
      }),
      expect.objectContaining({ status: 'failed', deploymentId: row?.id, detail: 'exit code 1' }),
    ]);
  });

  it('the same outcome reported again is not a change', async () => {
    await codeSpace(GITHUB, 'acme/sync-worker', 'acme/sync-worker');
    await report(await token(claims), body({ status: 'failed' }));
    await report(await token(claims), body({ status: 'failed' }));
    expect(raised().map((change) => change.status)).toEqual(['failed']);
  });

  it('a start that arrives after the end is not one either', async () => {
    await codeSpace(GITHUB, 'acme/sync-worker', 'acme/sync-worker');
    await report(await token(claims), body({ status: 'succeeded' }));
    await report(await token(claims), body());
    expect(raised().map((change) => change.status)).toEqual(['succeeded']);
  });

  it('a refused report raises nothing', async () => {
    await report(await token(claims), body());
    expect(raised()).toEqual([]);
  });
});

describe('a Bitbucket step’s report', () => {
  const claims = {
    iss: BITBUCKET_ISSUER,
    aud: 'ari:cloud:bitbucket::workspace/1111',
    repositoryUuid: '{8F2C1A9E-0000-4000-8000-00000000ABCD}',
    branchName: 'develop',
  };

  it('lands on the space by the repository’s UUID, with the keys fetched from its issuer', async () => {
    const repositoryId = await codeSpace(
      ATLASSIAN_BITBUCKET,
      'acme/portal-web',
      '8f2c1a9e-0000-4000-8000-00000000abcd'
    );
    const outcome = await report(
      await token(claims),
      body({ environment: 'Dev', status: 'succeeded' })
    );
    expect(outcome).toMatchObject({
      ok: true,
      repositoryId,
      environment: 'dev',
      status: 'succeeded',
    });
    expect(asked).toEqual([`${BITBUCKET_ISSUER}/keys.json`]);
    const [row] = await getDataStore().ciDeployments.recent([repositoryId], 1);
    expect(row).toMatchObject({
      branch: 'develop',
      runId: 'bitbucket:412',
      runUrl: 'https://bitbucket.org/acme/portal-web/pipelines/results/412',
      finishedAt: NOW,
    });
  });

  it('is refused for a repository no space built a pipeline for, or an environment the space does not have', async () => {
    await codeSpace(ATLASSIAN_BITBUCKET, 'acme/portal-web', '8f2c1a9e-0000-4000-8000-00000000abcd');
    expect(
      await report(await token({ ...claims, repositoryUuid: '{0000}' }), body())
    ).toMatchObject({ ok: false, status: 404 });
    expect(await report(await token(claims), body({ environment: 'qa' }))).toEqual({
      ok: false,
      status: 400,
      error: 'acme/portal-web has no environment qa in Renkei.',
    });
    expect(await getDataStore().ciDeployments.recent([], 10)).toEqual([]);
  });

  it('is taken for an environment the space has, whichever branch’s pipeline deploys it', async () => {
    // Only develop has a pipeline here, never put in a pull request: the
    // report for production still finds the space through that row.
    const store = getDataStore();
    const { id } = await repositoryFor('bitbucket', 'acme/intake');
    await store.ciEnvironments.replace(
      id,
      [
        { name: 'production', production: true, branches: ['main'] },
        { name: 'dev', production: false, branches: ['develop', 'feature/intake'] },
      ],
      'auth0|ada'
    );
    await store.ciPipelines.save(id, 'develop', {
      host: 'bitbucket',
      spec: specFor('dev', 'develop'),
      updatedBy: 'auth0|ada',
    });
    await store.ciRepositories.setRepoKey(id, '8f2c1a9e-0000-4000-8000-00000000abcd');
    expect(await report(await token(claims), body({ status: 'succeeded' }))).toMatchObject({
      ok: true,
      repositoryId: id,
      environment: 'production',
    });
    // A second branch of dev reports to dev, under the space's spelling.
    expect(
      await report(
        await token({ ...claims, branchName: 'feature/intake' }),
        body({ environment: 'DEV', status: 'succeeded', run: '413' })
      )
    ).toMatchObject({ ok: true, repositoryId: id, environment: 'dev' });
    const rows = await store.ciDeployments.recent([id], 10);
    expect(rows.map((r) => [r.environment, r.branch]).sort()).toEqual([
      ['dev', 'feature/intake'],
      ['production', 'develop'],
    ]);
  });

  it('a space that named no environments has its production one, and only that', async () => {
    const store = getDataStore();
    const { id } = await repositoryFor('bitbucket', 'acme/bare');
    await store.ciPipelines.save(id, 'main', {
      host: 'bitbucket',
      spec: specFor('production', 'main'),
      updatedBy: 'auth0|ada',
    });
    await store.ciRepositories.setRepoKey(id, '8f2c1a9e-0000-4000-8000-00000000abcd');
    expect(await report(await token(claims), body({ status: 'succeeded' }))).toMatchObject({
      ok: true,
      environment: 'production',
    });
    expect(await report(await token(claims), body({ environment: 'dev' }))).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it('never fetches keys for an issuer that is not Bitbucket’s own API', async () => {
    const outcome = await report(
      await token({
        ...claims,
        iss: 'https://evil.test/2.0/workspaces/acme/pipelines-config/identity/oidc',
      }),
      body()
    );
    expect(outcome).toEqual({
      ok: false,
      status: 401,
      error: 'The token was not issued by GitHub Actions or Bitbucket Pipelines.',
    });
    expect(asked).toEqual([]);
  });
});

describe('a pipeline written by hand', () => {
  const claims = {
    iss: GITHUB_ISSUER,
    aud: ORIGIN,
    repository: 'acme/handmade',
    ref: 'refs/heads/develop',
    sha: 'f04b6e9aa1',
    run_id: '77',
    run_attempt: '1',
    actor: 'jordan',
  };

  /** A repository Renkei keeps environments for, with no pipeline built here. */
  async function handmade(
    environments: string[],
    host: 'github' | 'bitbucket' = 'github',
    fullName = 'acme/handmade'
  ): Promise<string> {
    const repository = await repositoryFor(host, fullName);
    await getDataStore().ciEnvironments.replace(
      repository.id,
      environments.map((environment) => ({
        name: environment,
        production: environment === 'production',
        branches: [],
      })),
      'auth0|ada'
    );
    return repository.id;
  }

  it('reports nowhere while Renkei keeps nothing for its repository, and says how', async () => {
    expect(await report(await token(claims), body({ environment: 'dev' }))).toEqual({
      ok: false,
      status: 404,
      error:
        'Renkei keeps nothing for this repository: build its pipeline in Renkei, or take the report step from a code space’s Pipeline tab.',
    });
  });

  it('is taken once a code space is on the repository, with no pipeline built here', async () => {
    const id = await handmade(['production', 'dev']);
    const started = await report(await token(claims), body({ environment: 'Dev' }));
    expect(started).toMatchObject({
      ok: true,
      repositoryId: id,
      repository: 'acme/handmade',
      environment: 'dev',
      status: 'started',
      host: 'github',
    });
    await report(await token(claims), body({ environment: 'dev', status: 'succeeded' }));
    const rows = await getDataStore().ciDeployments.recent([id], 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      environment: 'dev',
      status: 'succeeded',
      commitSha: 'f04b6e9aa1',
      branch: 'develop',
      runId: 'github:77.1',
      actor: 'jordan',
    });
    // No pipeline row was made for it along the way.
    expect(await getDataStore().ciPipelines.listForRepository(id)).toEqual([]);
  });

  it('still refuses an environment the repository does not have', async () => {
    await handmade(['production']);
    expect(await report(await token(claims), body({ environment: 'qa' }))).toEqual({
      ok: false,
      status: 400,
      error: 'acme/handmade has no environment qa in Renkei.',
    });
  });

  it('another host’s repository of the same name does not take it', async () => {
    const id = await handmade(['production', 'dev'], 'bitbucket');
    await getDataStore().ciRepositories.setRepoKey(id, 'acme/handmade');
    expect(await report(await token(claims), body({ environment: 'dev' }))).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it('is recorded once for the repository, however many code spaces are on it', async () => {
    const id = await handmade(['production', 'dev']);
    for (const ownerSubject of ['auth0|ada', 'auth0|grace']) {
      await getDataStore().spaces.create({
        ownerSubject,
        name: 'handmade',
        description: null,
        toolConfig: null,
        repo: { provider: GITHUB, fullName: 'Acme/Handmade', branch: 'main' },
      });
    }
    expect(await report(await token(claims), body({ environment: 'dev' }))).toMatchObject({
      ok: true,
      repositoryId: id,
    });
    expect(await getDataStore().ciDeployments.recent([id], 10)).toHaveLength(1);
    expect(raiseChange).toHaveBeenCalledTimes(1);
  });

  it('of a repository kept under two names, the one that has the environment reported gets it', async () => {
    // Renamed on the host: its tokens name both the same.
    const renamed = await handmade(['production'], 'github', 'acme/handmade-2');
    await getDataStore().ciRepositories.setRepoKey(renamed, 'acme/handmade');
    const first = await handmade(['production', 'staging']);
    // The one without the environment changed last, so it is asked first.
    await getDataStore().ciRepositories.setRepoKey(renamed, 'acme/handmade');
    const taken = await report(await token(claims), body({ environment: 'staging' }));
    expect(taken).toMatchObject({ ok: true, repositoryId: first, environment: 'staging' });
    expect(await getDataStore().ciDeployments.recent([renamed], 10)).toEqual([]);
  });
});

describe('what a report must carry', () => {
  it('a bearer token', async () => {
    expect(await report(null, body())).toMatchObject({ ok: false, status: 401 });
    expect(await report('not-a-jwt', body())).toEqual({
      ok: false,
      status: 401,
      error: 'The bearer token is not a JWT.',
    });
  });

  it('an environment, a status and a commit; the rest is kept only when it reads right', () => {
    expect(readReportBody(body({ status: 'deploying' }))).toEqual({
      ok: false,
      error: 'Say whether it started, succeeded or failed.',
    });
    expect(readReportBody(body({ commit: 'main' }))).toEqual({
      ok: false,
      error: 'Say which commit deployed.',
    });
    expect(
      readReportBody(body({ target: 'Not A Target', run: 'x', detail: 'line\nbreak' }))
    ).toEqual({
      ok: true,
      body: {
        environment: 'production',
        status: 'started',
        commit: 'abc1234def',
        branch: 'main',
        run: null,
        target: null,
        detail: 'line break',
      },
    });
  });
});
