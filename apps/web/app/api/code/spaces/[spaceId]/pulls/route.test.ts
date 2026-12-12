/**
 * A code space's pull requests (GET /api/code/spaces/:id/pulls), on
 * a test database with the code host's adapter stood in: the summary the
 * space page's card reads, the full list the Pulls page reads, and a
 * host that cannot be read — no grant, or an API failure — answered as a
 * 502 carrying the host's own reason, which the card and page show
 * (pulls-summary.model.ts, pulls-page.model.ts). Only a member's space.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/code/repo-host', () => ({ hostAdapterFor: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { HostPullRequest } from '@/lib/code/repo-host';
import { GET } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');
const { hostAdapterFor: mockAdapterFor } = jest.requireMock<{ hostAdapterFor: jest.Mock }>(
  '@/lib/code/repo-host'
);

const ME = 'member@example.com';
const listPullRequests = jest.fn();

const pr = (number: number): HostPullRequest => ({
  number,
  title: `PR ${number}`,
  state: 'open',
  draft: false,
  sourceBranch: `feat/${number}`,
  destinationBranch: 'main',
  author: 'octocat',
  updatedAt: '2026-09-01T00:00:00.000Z',
  url: `https://github.com/acme/site/pull/${number}`,
});

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
  mockAdapterFor.mockReturnValue({ listPullRequests });
});

function codeSpace(owner = ME): Promise<string> {
  return getDataStore().spaces.create({
    ownerSubject: owner,
    name: 'Site',
    description: null,
    toolConfig: null,
    repo: { provider: 'github', fullName: 'acme/site', branch: 'main' },
  });
}

function read(spaceId: string, query = '') {
  return GET(new NextRequest(`http://test.local/api/code/spaces/${spaceId}/pulls${query}`), {
    params: Promise.resolve({ spaceId }),
  });
}

describe('GET /api/code/spaces/:id/pulls', () => {
  it('lists the open pull requests with the person’s own grant on the space’s host', async () => {
    listPullRequests.mockResolvedValue({
      ok: true,
      pullRequests: [pr(42), pr(41)],
      hasMore: false,
    });
    const spaceId = await codeSpace();

    const response = await read(spaceId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ pullRequests: [pr(42), pr(41)], hasMore: false });
    expect(mockAdapterFor).toHaveBeenCalledWith('github', expect.objectContaining({ subject: ME }));
    expect(listPullRequests).toHaveBeenCalledWith('acme/site', { state: 'open', max: 25 });
  });

  it('answers the card just the count, whether there are more, and the most recent', async () => {
    listPullRequests.mockResolvedValue({ ok: true, pullRequests: [pr(42), pr(41)], hasMore: true });
    const spaceId = await codeSpace();

    expect(await (await read(spaceId, '?view=summary')).json()).toEqual({
      openCount: 2,
      hasMore: true,
      mostRecent: pr(42),
    });
  });

  it('answers no most recent when none are open', async () => {
    listPullRequests.mockResolvedValue({ ok: true, pullRequests: [], hasMore: false });
    const spaceId = await codeSpace();
    expect(await (await read(spaceId, '?view=summary')).json()).toEqual({
      openCount: 0,
      hasMore: false,
      mostRecent: null,
    });
  });

  it('passes the host’s reason on when it cannot be read, as a 502', async () => {
    const reason = 'GitHub is not connected. Connect it on the Connectors page, then try again.';
    listPullRequests.mockResolvedValue({ ok: false, error: reason });
    const spaceId = await codeSpace();

    for (const query of ['', '?view=summary']) {
      const response = await read(spaceId, query);
      expect(response.status).toBe(502);
      expect((await response.json()).error).toBe(reason);
    }
  });

  it('refuses a host it has no adapter for', async () => {
    mockAdapterFor.mockReturnValue(null);
    const spaceId = await codeSpace();
    const response = await read(spaceId);
    expect(response.status).toBe(409);
  });

  it('is only for a space the person can reach', async () => {
    const someoneElses = await codeSpace('owner@example.com');
    expect((await read(someoneElses)).status).toBe(404);
    expect(listPullRequests).not.toHaveBeenCalled();
  });
});
