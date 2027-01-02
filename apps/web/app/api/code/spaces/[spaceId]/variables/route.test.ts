/**
 * Saving pipeline variables (PUT /api/code/spaces/:id/variables), on a
 * test database with the host stood in for: who may save, which set a save
 * names, and — the reason this route has a test of its own — that a value
 * goes to the host and nowhere else: not into the audit log, not into a
 * log line, not back in the answer. What the host is then asked is
 * lib/code/host-variables.test.ts.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/code/access', () => ({
  ...jest.requireActual('@/lib/code/access'),
  grantScopes: jest.fn(),
}));
// The people here hold every permission: what a space's role allows is what is tested.
jest.mock('@/lib/held', () => ({ heldBy: async () => ['*'] }));
jest.mock('@/lib/code/github-browse', () => ({ githubAuthFor: jest.fn(async () => ({})) }));
jest.mock('@/lib/code/bitbucket-browse', () => ({ bitbucketAuthFor: jest.fn(async () => ({})) }));
jest.mock('@/lib/code/host-variables', () => ({
  ...jest.requireActual('@/lib/code/host-variables'),
  applyGithubVariables: jest.fn(),
  applyBitbucketVariables: jest.fn(),
}));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { seenRepository } from '@/lib/ci/repository-fixture';
import { grantResourceAccess } from '@/lib/chat/access';
import { PUT } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');
const { grantScopes } = jest.requireMock<{ grantScopes: jest.Mock }>('@/lib/code/access');
const { applyGithubVariables, applyBitbucketVariables } = jest.requireMock<{
  applyGithubVariables: jest.Mock;
  applyBitbucketVariables: jest.Mock;
}>('@/lib/code/host-variables');
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);
const { logger } = jest.requireMock<{ logger: Record<string, jest.Mock> }>('@/lib/logger');

const OWNER = 'owner@example.com';
const VIEWER = 'viewer@example.com';
const SECRET = 'tok-never-written-down-9f2c';

useTestDataStore();

let repositoryId = '';

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: OWNER, roles: ['renkei-user'] });
  grantScopes.mockResolvedValue(['actions:configure', 'pipeline:variable']);
  const applied = {
    ok: true,
    created: false,
    applied: { added: ['DEPLOY_TOKEN'], changed: [], removed: [], errors: [] },
  };
  applyGithubVariables.mockResolvedValue(applied);
  applyBitbucketVariables.mockResolvedValue(applied);
});

/** A code space whose owner was seen to read its repository. */
async function space(provider: 'github' | 'atlassian-bitbucket' = 'github'): Promise<string> {
  repositoryId = (
    await seenRepository(provider === 'github' ? 'github' : 'bitbucket', 'acme/billing', OWNER)
  ).id;
  return getDataStore().spaces.create({
    ownerSubject: OWNER,
    name: 'Billing',
    description: null,
    toolConfig: null,
    repo: { provider, fullName: 'acme/billing', branch: 'main' },
  });
}

function save(spaceId: string, body: unknown) {
  return PUT(
    new NextRequest(`http://test.local/api/code/spaces/${spaceId}/variables`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ spaceId }) }
  );
}

const change = {
  scope: 'repository',
  set: [{ key: 'DEPLOY_TOKEN', value: SECRET, secured: true }],
  remove: [],
};

describe('PUT /api/code/spaces/:id/variables', () => {
  it('sends the change to the space’s host, the repository’s set unless an environment is named', async () => {
    const spaceId = await space();
    const response = await save(spaceId, change);
    expect(response.status).toBe(200);
    expect(applyGithubVariables).toHaveBeenCalledWith(expect.anything(), 'acme/billing', null, {
      set: [{ key: 'DEPLOY_TOKEN', value: SECRET, secured: true }],
      remove: [],
    });
    expect(applyBitbucketVariables).not.toHaveBeenCalled();
  });

  it('a Bitbucket project’s change goes to Bitbucket', async () => {
    const spaceId = await space('atlassian-bitbucket');
    expect((await save(spaceId, change)).status).toBe(200);
    expect(applyBitbucketVariables).toHaveBeenCalled();
    expect(applyGithubVariables).not.toHaveBeenCalled();
  });

  it('an environment’s set is one of the space’s own environments, named as the space spells it', async () => {
    const spaceId = await space();
    await getDataStore().ciEnvironments.replace(
      repositoryId,
      [
        { name: 'Production', production: true, branches: ['main'] },
        { name: 'dev', production: false, branches: ['develop'] },
      ],
      OWNER
    );
    await save(spaceId, { ...change, scope: 'environment', environment: 'production' });
    expect(applyGithubVariables.mock.calls[0]?.[2]).toEqual({
      name: 'Production',
      production: true,
    });
    const unknown = await save(spaceId, { ...change, scope: 'environment', environment: 'qa' });
    expect(unknown.status).toBe(400);
    expect(applyGithubVariables).toHaveBeenCalledTimes(1);
  });

  it('a value goes to the host and nowhere else: not the audit log, a log line or the answer', async () => {
    const spaceId = await space();
    applyGithubVariables.mockResolvedValue({
      ok: true,
      created: false,
      applied: {
        added: ['DEPLOY_TOKEN'],
        changed: [],
        removed: [],
        errors: ['OTHER: GitHub refused it.'],
      },
    });
    const response = await save(spaceId, change);
    const answered = JSON.stringify(await response.json());
    const audited = JSON.stringify(recordAuditEvent.mock.calls);
    const logged = JSON.stringify(Object.values(logger).flatMap((fn) => fn.mock.calls));
    for (const text of [answered, audited, logged]) expect(text).not.toContain(SECRET);
    // The audit log says which names changed, and which were saved as secrets.
    expect(recordAuditEvent.mock.calls[0]?.[0]).toMatchObject({
      action: 'code.variables.saved',
      actorSubject: OWNER,
      details: { added: ['DEPLOY_TOKEN'], secrets: ['DEPLOY_TOKEN'], environment: null },
    });
  });

  it('a viewer of the space cannot save', async () => {
    const spaceId = await space();
    await grantResourceAccess(OWNER, 'space', spaceId, {
      granteeSubject: VIEWER,
      role: 'viewer',
      expiresAt: null,
    });
    mockGetSession.mockResolvedValue({ subject: VIEWER, roles: ['renkei-user'] });
    expect((await save(spaceId, change)).status).toBe(403);
    expect(applyGithubVariables).not.toHaveBeenCalled();
  });

  it('a connection that cannot set variables is told so before the host is asked', async () => {
    const spaceId = await space();
    grantScopes.mockResolvedValue(['repository']);
    const response = await save(spaceId, change);
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/Reconnect GitHub on the Connectors page/);
    expect(applyGithubVariables).not.toHaveBeenCalled();
  });

  it('a change that is not one is refused whole, and the old text form is not read', async () => {
    const spaceId = await space();
    expect((await save(spaceId, { scope: 'repository', set: [], remove: [] })).status).toBe(400);
    expect((await save(spaceId, { text: `secret DEPLOY_TOKEN=${SECRET}` })).status).toBe(400);
    expect(applyGithubVariables).not.toHaveBeenCalled();
  });

  it('making the host’s environment needs no variable', async () => {
    const spaceId = await space();
    const response = await save(spaceId, {
      scope: 'environment',
      environment: 'production',
      create: true,
      set: [],
      remove: [],
    });
    expect(response.status).toBe(200);
    expect(applyGithubVariables.mock.calls[0]?.[3]).toEqual({ set: [], remove: [] });
  });

  it('a host that does not take the change is a 502 with its reason', async () => {
    const spaceId = await space();
    applyGithubVariables.mockResolvedValue({ ok: false, error: 'GitHub is down.' });
    const response = await save(spaceId, change);
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe('GitHub is down.');
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});
