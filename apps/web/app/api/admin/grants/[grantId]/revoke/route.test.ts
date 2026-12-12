/**
 * Operator revoke of a connector grant also ends the grant owner's MCP
 * bearer credentials: an access or refresh token issued to them would
 * otherwise keep naming them as the caller until it expired.
 */

jest.mock('@/lib/access', () => ({ checkAccess: jest.fn(), ROLE_OPERATOR: 'renkei-operator' }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({ invalidateToolCatalogCache: jest.fn() }));

import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { POST } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);
const { invalidateToolCatalogCache: mockInvalidate } = jest.requireMock<{
  invalidateToolCatalogCache: jest.Mock;
}>('@/lib/mcp-tools/tool-catalog');

const EXPIRES = new Date('2030-01-01T00:00:00.000Z');

const db = useTestDataStore();

/** One microsoft grant (owner `subject`), plus tokens for its owner and for someone else. */
async function seeded(subject: string | null): Promise<void> {
  await db.seed({
    provider_grants: [
      {
        provider: 'microsoft',
        provider_account_id: 'acct-1',
        subject,
        display_name: 'Bob',
        client_id: 'client',
        encrypted_access_token: 'a',
        encrypted_refresh_token: 'r',
        expires_at: EXPIRES,
      },
    ],
    oauth_clients: [{ client_id: 'c', client_secret_hash: 'h', redirect_uris: ['https://x'] }],
    oauth_access_tokens: [
      { token_hash: 'a1', client_id: 'c', subject: 'bob@example.com', expires_at: EXPIRES },
      { token_hash: 'a2', client_id: 'c', subject: 'ann@example.com', expires_at: EXPIRES },
    ],
    oauth_refresh_tokens: [
      {
        token_hash: 'r1',
        token_id: '00000000-0000-4000-8000-000000000701',
        client_id: 'c',
        subject: 'bob@example.com',
        expires_at: EXPIRES,
      },
    ],
  });
}

function revoke(provider = 'microsoft') {
  return POST(
    new NextRequest('http://localhost/api/admin/grants/acct-1/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider }),
    }),
    { params: Promise.resolve({ grantId: 'acct-1' }) }
  );
}

/** What of the seeded grant and tokens is still there, read through the store. */
async function left() {
  const store = getDataStore();
  const grant = await store.providerGrants.find('microsoft', 'acct-1');
  const accessTokens = await Promise.all(
    ['a1', 'a2'].map(
      async (hash) => (await store.oauthTokens.findAccessToken(hash, 'jira'))?.subject
    )
  );
  // A refresh token presented by another client is refused without being
  // touched, and one that is gone is not found: that tells whether it is left.
  const { outcome } = await store.oauthTokens.rotateRefreshToken({
    presentedHash: 'r1',
    clientId: 'not-c',
    now: new Date(),
    next: { tokenId: randomUUID(), tokenHash: 'next-r1' },
    access: { tokenHash: 'access-r1', expiresAt: EXPIRES },
  });
  return {
    grants: grant ? 1 : 0,
    accessTokens: accessTokens.filter((subject) => subject !== undefined),
    refreshTokens: outcome === 'client_mismatch' ? ['bob@example.com'] : [],
  };
}

describe('POST /api/admin/grants/{grantId}/revoke', () => {
  beforeEach(() => {
    mockInvalidate.mockReset();
    mockCheckAccess
      .mockReset()
      .mockResolvedValue({ subject: 'op@example.com', roles: ['renkei-operator'] });
  });

  it("deletes the grant and the owner's MCP access and refresh tokens", async () => {
    await seeded('bob@example.com');

    const response = await revoke();

    expect(response.status).toBe(200);
    expect(await left()).toEqual({
      grants: 0,
      accessTokens: ['ann@example.com'],
      refreshTokens: [],
    });
    expect(mockInvalidate).toHaveBeenCalledWith('bob@example.com');
  });

  it('leaves tokens alone for a legacy grant with no owning subject', async () => {
    await seeded(null);
    const response = await revoke();
    expect(response.status).toBe(200);
    expect(await left()).toEqual({
      grants: 0,
      accessTokens: ['bob@example.com', 'ann@example.com'],
      refreshTokens: ['bob@example.com'],
    });
  });

  it('404s for a grant of another provider, changing nothing', async () => {
    await seeded('bob@example.com');
    const response = await revoke('zoom');
    expect(response.status).toBe(404);
    expect((await left()).grants).toBe(1);
  });
});
