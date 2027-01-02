/**
 * The sign-in start's throttle: every call inserts a pending state row and
 * fetches the IdP's discovery document with no session to gate on, so a
 * flood from one address is refused before the store is written.
 */

jest.mock('@/lib/tenant-operations', () => ({ getTenantOidc: jest.fn() }));
jest.mock('@/lib/safe-fetch', () => ({ safeFetch: jest.fn() }));

import { NextRequest } from 'next/server';
import { registerDataStore, resetDataStore } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import { resetInboundLimits } from '@/lib/inbound-rate-limit';
import { GET } from './route';

const { getTenantOidc: mockGetTenantOidc } = jest.requireMock<{ getTenantOidc: jest.Mock }>(
  '@/lib/tenant-operations'
);

function loginRequest(): NextRequest {
  return new NextRequest('http://localhost/api/auth/oidc/login', {
    headers: { 'x-forwarded-for': '203.0.113.3' },
  });
}

describe('GET /api/auth/oidc/login throttle', () => {
  let created: string[];
  let offered: { provider: string; clientId: string; enabled: boolean }[];
  let password: boolean;

  beforeEach(() => {
    resetInboundLimits();
    created = [];
    offered = [];
    password = false;
    registerDataStore(
      fakeDataStore({
        pendingSignins: {
          create: async (pending) => {
            created.push(pending.state);
          },
        },
        signInProviders: {
          get: async (provider) =>
            provider === 'password' && password
              ? {
                  provider,
                  clientId: '',
                  clientSecret: '',
                  enabled: true,
                  issuer: null,
                  updatedAt: new Date(0),
                }
              : null,
          list: async () =>
            offered.map((row) => ({
              ...row,
              clientSecret: 'sealed',
              issuer: null,
              updatedAt: new Date(0),
            })),
        },
      })
    );
    mockGetTenantOidc.mockReset().mockResolvedValue({
      ok: true,
      val: { issuer: 'https://idp.example', clientId: 'renkei', clientSecret: 's' },
    });
  });

  afterEach(() => resetDataStore());

  it('refuses the 31st sign-in start from one address in a minute before the store', async () => {
    for (let i = 0; i < 30; i += 1) {
      const response = await GET(loginRequest());
      expect(response.status).not.toBe(429);
    }
    expect(created).toHaveLength(30);
    created.length = 0;

    const throttled = await GET(loginRequest());
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(created).toHaveLength(0);
  });

  it('leaves for the IdP with a PKCE challenge, keeping the verifier for the callback', async () => {
    const response = await GET(loginRequest());
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get('state')).toBe(created[0]);
  });

  it('sends the browser to pick when the organization offers another way in', async () => {
    offered = [{ provider: 'google', clientId: 'g', enabled: true }];
    const response = await GET(
      new NextRequest('http://localhost/api/auth/oidc/login?redirect=%2Fprojects', {
        headers: { 'x-forwarded-for': '203.0.113.3' },
      })
    );
    const location = new URL(response.headers.get('location') ?? '');
    expect(`${location.pathname}${location.search}`).toBe('/sign-in?redirect=%2Fprojects');
    expect(created).toHaveLength(0);
  });

  it('sends the browser to pick when a password is the only other way in', async () => {
    password = true;
    const response = await GET(loginRequest());
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/sign-in');
    expect(created).toHaveLength(0);
  });

  it('goes on to the IdP when the person picked the organization, or the other way is switched off', async () => {
    offered = [{ provider: 'google', clientId: 'g', enabled: true }];
    const picked = await GET(
      new NextRequest('http://localhost/api/auth/oidc/login?choice=organization', {
        headers: { 'x-forwarded-for': '203.0.113.3' },
      })
    );
    expect(new URL(picked.headers.get('location') ?? '').pathname).not.toBe('/sign-in');

    offered = [{ provider: 'google', clientId: 'g', enabled: false }];
    const only = await GET(loginRequest());
    expect(new URL(only.headers.get('location') ?? '').pathname).not.toBe('/sign-in');
    expect(created).toHaveLength(2);
  });
});
