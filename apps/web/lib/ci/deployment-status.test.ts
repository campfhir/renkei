/**
 * What the deployments tools answer a chat or an agent, on a database
 * of the test's own: the code spaces a person owns or was given, each environment
 * with its last deployment and the health its application reports — and
 * nobody else's spaces, no token, no variable.
 */

jest.mock('./deployment-changes', () => ({
  raiseChange: jest.fn(async () => true),
  settleHealth: jest.fn(async () => null),
}));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { codeSpacesOf, deploymentHistory, spaceStatus, statusText } from './deployment-status';
import { getSpaceRow, type SpaceRow } from '@/lib/chat/spaces';
import { issueHealthToken, recordCheckIn } from './health';
import { repositoryFor } from './repository';
import { seenRepository } from './repository-fixture';

const ADA = 'auth0|ada';
const BOB = 'auth0|bob';
const AT = Date.parse('2026-11-24T10:00:00Z');
const MINUTE = 60_000;

/** A code space whose owner was seen to read its repository, so it shows what the repository keeps. */
async function codeSpace(owner: string, name: string): Promise<string> {
  const fullName = `acme/${name.toLowerCase()}`;
  await seenRepository('bitbucket', fullName, owner);
  return getDataStore().spaces.create({
    ownerSubject: owner,
    name,
    description: null,
    toolConfig: null,
    repo: { provider: 'atlassian-bitbucket', fullName, branch: 'main' },
  });
}

async function spaceOf(spaceId: string): Promise<SpaceRow> {
  const space = await getSpaceRow(spaceId);
  if (!space) throw new Error('no such space');
  return space;
}

/** The id of the repository a space made by codeSpace is on. */
async function repositoryOf(spaceId: string): Promise<string> {
  const space = await spaceOf(spaceId);
  return (await repositoryFor('bitbucket', space.repo?.fullName ?? '')).id;
}

async function deployed(
  spaceId: string,
  status: 'started' | 'succeeded' | 'failed',
  run: string,
  at: number
) {
  await getDataStore().ciDeployments.record({
    repositoryId: await repositoryOf(spaceId),
    environment: 'production',
    status,
    commitSha: `${run}c1d9e7af0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5`.slice(0, 40),
    branch: 'main',
    target: null,
    runId: `bitbucket:${run}`,
    runUrl: `https://bitbucket.org/acme/shop/pipelines/results/${run}`,
    detail: status === 'failed' ? 'exit code 1' : null,
    actor: null,
    at: new Date(at),
  });
}

useTestDataStore();

describe('whose spaces', () => {
  it('the code spaces a person owns and those shared with them, by name', async () => {
    const shop = await codeSpace(ADA, 'Shop');
    const billing = await codeSpace(BOB, 'Billing');
    await codeSpace(BOB, 'Secret');
    await getDataStore().spaces.create({
      ownerSubject: ADA,
      name: 'Notes',
      description: null,
      toolConfig: null,
    });
    await getDataStore().resourceGrants.upsert({
      resourceKind: 'space',
      resourceId: billing,
      ownerSubject: BOB,
      granteeSubject: ADA,
      role: 'viewer',
      expiresAt: null,
    });
    expect((await codeSpacesOf(ADA)).map((p) => p.name)).toEqual(['Billing', 'Shop']);
    expect((await codeSpacesOf(ADA, shop)).map((p) => p.name)).toEqual(['Shop']);
  });

  it('nobody else’s, even asked for by id', async () => {
    const secret = await codeSpace(BOB, 'Secret');
    expect(await codeSpacesOf(ADA, secret)).toEqual([]);
  });
});

describe('how a space stands', () => {
  it('shows the last deployment, what is running, and the health reported', async () => {
    const id = await codeSpace(ADA, 'Shop');
    const [space] = await codeSpacesOf(ADA, id);
    if (!space) throw new Error('no space');
    await deployed(id, 'succeeded', '7', AT - 60 * MINUTE);
    await deployed(id, 'failed', '8', AT - 10 * MINUTE);
    const { token } = await issueHealthToken(
      await repositoryOf(id),
      'production',
      ADA,
      new Date(AT - 30 * MINUTE)
    );
    await recordCheckIn({
      authorization: `Bearer ${token}`,
      body: {
        status: 'degraded',
        message: 'queue depth 40',
        version: '1.4.2',
        nextCheckInSeconds: 60,
      },
      now: new Date(AT),
    });

    const status = await spaceStatus(space, new Date(AT + 30_000));
    expect(status.environments).toHaveLength(1);
    expect(status.environments[0]).toMatchObject({
      name: 'production',
      production: true,
      latest: { status: 'failed', detail: 'exit code 1' },
      running: { status: 'succeeded' },
      health: { state: 'degraded', missed: 0, message: 'queue depth 40', version: '1.4.2' },
    });
    const text = statusText([status]);
    expect(text).toContain(`Space "Shop" (acme/shop) — id ${id}`);
    expect(text).toContain('production (production)');
    expect(text).toContain('last deployment: failed commit 8c1d9e7 from main');
    expect(text).toContain('running: succeeded commit 7c1d9e7');
    expect(text).toContain('health: degraded');
    expect(text).toContain('said: queue depth 40');
    // The token and its hint stay out.
    expect(JSON.stringify(status)).not.toContain(token);
    expect(JSON.stringify(status)).not.toContain(token.slice(-4));
  });

  it('reads silence as the page does: potentially failing, then failed', async () => {
    const id = await codeSpace(ADA, 'Shop');
    const [space] = await codeSpacesOf(ADA, id);
    if (!space) throw new Error('no space');
    const { token } = await issueHealthToken(
      await repositoryOf(id),
      'production',
      ADA,
      new Date(AT - MINUTE)
    );
    await recordCheckIn({
      authorization: `Bearer ${token}`,
      body: { status: 'healthy', nextCheckInSeconds: 60 },
      now: new Date(AT),
    });
    const late = await spaceStatus(space, new Date(AT + 2 * MINUTE));
    expect(late.environments[0]?.health).toMatchObject({ state: 'late', missed: 1 });
    expect(statusText([late])).toContain('potentially failing (a check-in is overdue)');
    const failed = await spaceStatus(space, new Date(AT + 4 * MINUTE));
    expect(failed.environments[0]?.health?.state).toBe('failed');
  });

  it('says so when nothing was reported and the application does not check in', async () => {
    const id = await codeSpace(ADA, 'Shop');
    const [space] = await codeSpacesOf(ADA, id);
    if (!space) throw new Error('no space');
    const text = statusText([await spaceStatus(space, new Date(AT))]);
    expect(text).toContain('last deployment: none reported');
    expect(text).toContain('health: the application does not check in');
    expect(statusText([])).toBe('No code space of yours has anything to show.');
  });
});

describe('a space’s history', () => {
  it('is its deployments newest first, one environment’s when asked', async () => {
    const id = await codeSpace(ADA, 'Shop');
    await deployed(id, 'succeeded', '7', AT - 60 * MINUTE);
    await deployed(id, 'failed', '8', AT - 10 * MINUTE);
    expect((await deploymentHistory(await spaceOf(id), null, 10)).map((d) => d.status)).toEqual([
      'failed',
      'succeeded',
    ]);
    expect(await deploymentHistory(await spaceOf(id), 'PRODUCTION', 1)).toHaveLength(1);
    expect(await deploymentHistory(await spaceOf(id), 'staging', 10)).toEqual([]);
  });
});

describe('two people on one repository', () => {
  async function onShop(owner: string, name: string): Promise<SpaceRow> {
    const id = await getDataStore().spaces.create({
      ownerSubject: owner,
      name,
      description: null,
      toolConfig: null,
      repo: { provider: 'atlassian-bitbucket', fullName: 'acme/shop', branch: 'main' },
    });
    return spaceOf(id);
  }

  it('each sees the deployments in their own space, once seen to read the repository', async () => {
    const adas = await onShop(ADA, 'Ada’s shop');
    const bobs = await onShop(BOB, 'Bob’s shop');
    const repository = await seenRepository('bitbucket', 'acme/shop', ADA);
    await getDataStore().ciDeployments.record({
      repositoryId: repository.id,
      environment: 'production',
      status: 'succeeded',
      commitSha: 'abc1234',
      branch: 'main',
      target: null,
      runId: 'bitbucket:7',
      runUrl: null,
      detail: null,
      actor: null,
      at: new Date(AT),
    });
    expect(await deploymentHistory(adas, null, 10)).toHaveLength(1);
    // Bob only typed the repository's name: nothing of it shows in his space.
    expect(await deploymentHistory(bobs, null, 10)).toEqual([]);
    expect((await spaceStatus(bobs, new Date(AT))).environments[0]?.latest).toBeNull();
    await seenRepository('bitbucket', 'acme/shop', BOB);
    expect(await deploymentHistory(bobs, null, 10)).toHaveLength(1);
    expect((await spaceStatus(bobs, new Date(AT))).environments[0]?.latest?.status).toBe(
      'succeeded'
    );
  });
});
