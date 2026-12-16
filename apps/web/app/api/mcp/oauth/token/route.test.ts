/**
 * security: the token endpoint is unauthenticated until a client secret
 * verifies, so a flood from one address must be refused before the org's
 * settings or the database are read.
 */

jest.mock('@renkei/db', () => ({ getDataStore: jest.fn() }));
jest.mock('@renkei/settings', () => ({ getOrgSettings: jest.fn() }));

import { NextRequest } from 'next/server';
import { resetInboundLimits } from '@/lib/inbound-rate-limit';
import { POST } from './route';

const { getDataStore: mockGetDataStore } = jest.requireMock<{ getDataStore: jest.Mock }>(
  '@renkei/db'
);
const { getOrgSettings: mockGetOrgSettings } = jest.requireMock<{ getOrgSettings: jest.Mock }>(
  '@renkei/settings'
);

function tokenRequest(ip: string): NextRequest {
  return new NextRequest(`http://localhost/api/mcp/oauth/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': ip,
    },
    body: 'grant_type=refresh_token&refresh_token=guess',
  });
}

describe('POST /api/mcp/oauth/token throttle', () => {
  beforeEach(() => {
    resetInboundLimits();
    mockGetOrgSettings.mockReset().mockResolvedValue({ ok: false, err: 'DB_ERROR' });
    mockGetDataStore.mockReset();
  });

  it('refuses the 61st request from one address in a minute before reading anything', async () => {
    for (let i = 0; i < 60; i += 1) {
      const response = await POST(tokenRequest('203.0.113.1'));
      expect(response.status).not.toBe(429);
    }
    mockGetOrgSettings.mockClear();
    mockGetDataStore.mockClear();

    const throttled = await POST(tokenRequest('203.0.113.1'));
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(await throttled.json()).toMatchObject({ error: 'slow_down' });
    expect(mockGetOrgSettings).not.toHaveBeenCalled();
    expect(mockGetDataStore).not.toHaveBeenCalled();
  });

  it('keeps a different address on its own budget', async () => {
    for (let i = 0; i < 61; i += 1) {
      await POST(tokenRequest('203.0.113.1'));
    }
    const other = await POST(tokenRequest('203.0.113.2'));
    expect(other.status).not.toBe(429);
  });
});
