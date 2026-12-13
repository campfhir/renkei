/**
 * Asking for a larger checkout (POST /api/code/spaces/:id/size-request),
 * on a test database: what sandbox-size-requests.spec.ts checked through
 * a page before — one open ask per space (409), more than the current
 * limit and at most 64 GB, a reason required, and only a member's space.
 * The dialog's own rules are size-request.model.test.ts.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { latestSizeRequest } from '@/lib/code/size-requests';
import { POST } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

const GB = 1_073_741_824;
const ME = 'member@example.com';

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  invalidateSettingsCache();
  mockGetSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
});

afterEach(() => {
  invalidateSettingsCache();
});

function codeSpace(owner = ME, repo = true): Promise<string> {
  return getDataStore().spaces.create({
    ownerSubject: owner,
    name: 'Monorepo',
    description: null,
    toolConfig: null,
    ...(repo ? { repo: { provider: 'bitbucket', fullName: 'acme/monorepo', branch: 'main' } } : {}),
  });
}

function ask(spaceId: string, body: unknown) {
  return POST(
    new NextRequest(`http://test.local/api/code/spaces/${spaceId}/size-request`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ spaceId }) }
  );
}

describe('POST /api/code/spaces/:id/size-request', () => {
  it('files a request that waits for an admin', async () => {
    const spaceId = await codeSpace();

    const response = await ask(spaceId, {
      requestedBytes: 24 * GB,
      reason: '  Monorepo with vendored toolchains  ',
    });

    expect(response.status).toBe(201);
    expect(await latestSizeRequest(spaceId)).toMatchObject({
      status: 'pending',
      requestedBytes: 24 * GB,
      requestedBy: ME,
      reason: 'Monorepo with vendored toolchains',
    });
  });

  it('refuses a second ask while the first waits', async () => {
    const spaceId = await codeSpace();
    expect((await ask(spaceId, { requestedBytes: 24 * GB, reason: 'first' })).status).toBe(201);

    const duplicate = await ask(spaceId, { requestedBytes: 30 * GB, reason: 'again' });

    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error).toBe('A request for this space is already waiting');
    expect((await latestSizeRequest(spaceId))?.requestedBytes).toBe(24 * GB);
  });

  it('asks for more than the organization’s limit, never at or under it', async () => {
    const spaceId = await codeSpace();
    const atLimit = await ask(spaceId, { requestedBytes: 8 * GB, reason: 'more' });
    expect(atLimit.status).toBe(400);
    expect((await atLimit.json()).error).toBe('Ask for more than the current limit');

    // The limit is the organization's as stored now.
    await setOrgSettings({ sandboxWorkspaceMaxBytes: 12 * GB });
    invalidateSettingsCache();
    expect((await ask(spaceId, { requestedBytes: 10 * GB, reason: 'more' })).status).toBe(400);
    expect(await latestSizeRequest(spaceId)).toBeNull();
  });

  it('asks for at most 64 GB', async () => {
    const spaceId = await codeSpace();
    const response = await ask(spaceId, { requestedBytes: 65 * GB, reason: 'all of it' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('The most that can be requested is 64 GB');
  });

  it('needs a reason', async () => {
    const spaceId = await codeSpace();
    expect((await ask(spaceId, { requestedBytes: 24 * GB, reason: '   ' })).status).toBe(400);
    expect((await ask(spaceId, { requestedBytes: 24 * GB })).status).toBe(400);
    expect(await latestSizeRequest(spaceId)).toBeNull();
  });

  it('is only for a code space the person can reach', async () => {
    const someoneElses = await codeSpace('owner@example.com');
    expect((await ask(someoneElses, { requestedBytes: 24 * GB, reason: 'x' })).status).toBe(404);

    const space = await codeSpace(ME, false);
    expect((await ask(space, { requestedBytes: 24 * GB, reason: 'x' })).status).toBe(404);
  });

  it('needs a signed-in person', async () => {
    mockGetSession.mockResolvedValue(null);
    const spaceId = await codeSpace();
    expect((await ask(spaceId, { requestedBytes: 24 * GB, reason: 'x' })).status).toBe(401);
  });
});
