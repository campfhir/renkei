/**
 * @jest-environment node
 *
 * The organization's sign-in as shown, on a database of the test's own:
 * what a save keeps, which files become a logo, how a logo is served to
 * someone signed out, and who may change any of it.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import { GET as served } from '@/app/api/auth/branding/logo/[theme]/route';
import { UPLOADED_PICTURE_POLICY } from '@/lib/security-headers';
import { getSignInBranding } from '@/lib/sign-in/branding';
import { DELETE as removeLogo, PUT as putLogo } from './logo/[theme]/route';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const BASE = 'http://test.local/api/admin/sign-in-branding';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><script>x()</script></svg>';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const of = (theme: string) => ({ params: Promise.resolve({ theme }) });
const upload = (theme: string, body: BodyInit) =>
  putLogo(new NextRequest(`${BASE}/logo/${theme}`, { method: 'PUT', body }), of(theme));
const say = (body: unknown) =>
  PUT(new NextRequest(BASE, { method: 'PUT', body: JSON.stringify(body) }));
const serve = (theme: string) => served(new Request(`http://test.local/logo/${theme}`), of(theme));

useTestDataStore();

beforeAll(() => {
  // Each test has a database of its own: nothing read from one is kept for the next.
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
});

beforeEach(() => {
  mockCheckAccess.mockResolvedValue({
    subject: 'operator',
    roles: ['renkei-operator'],
    actor: { subject: 'operator', name: 'Ada Lovelace', email: 'ada@example.test' },
  });
});

describe('the organization’s sign-in, as shown', () => {
  it('starts as the app’s own: no words, no logo', async () => {
    expect(await (await GET()).json()).toEqual({
      buttonText: '',
      logos: { light: null, dark: null },
    });
    expect((await serve('light')).status).toBe(404);
  });

  it('keeps the button’s words, tidied, and refuses ones too long', async () => {
    expect(await (await say({ buttonText: '  Sign in with SSO ' })).json()).toMatchObject({
      buttonText: 'Sign in with SSO',
    });
    expect((await getSignInBranding()).buttonText).toBe('Sign in with SSO');
    expect((await say({ buttonText: 'x'.repeat(61) })).status).toBe(400);
    expect((await say({})).status).toBe(400);
    expect((await getSignInBranding()).buttonText).toBe('Sign in with SSO');
  });

  it('a logo is kept per theme, and each has an address of its own', async () => {
    const light = await (await upload('light', PNG)).json();
    expect(light.logos.light).toMatch(/^\/api\/auth\/branding\/logo\/light\?v=\d+$/);
    expect(light.logos.dark).toBeNull();
    const both = await (await upload('dark', SVG)).json();
    expect(both.logos.dark).toMatch(/^\/api\/auth\/branding\/logo\/dark\?v=\d+$/);

    const png = await serve('light');
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(PNG);
  });

  it('an SVG is served as a picture that may run and load nothing', async () => {
    await upload('dark', SVG);
    const answer = await serve('dark');
    expect(answer.headers.get('content-type')).toBe('image/svg+xml');
    expect(answer.headers.get('content-security-policy')).toBe(UPLOADED_PICTURE_POLICY);
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await answer.text()).toBe(SVG);
  });

  it('a file is what its bytes are, whatever it was called: a page is no logo', async () => {
    const page = new Blob(['<html><script>x()</script></html>'], { type: 'image/svg+xml' });
    const refused = await upload('light', page);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'Use an SVG, PNG, JPEG or WebP.' });
    expect((await upload('light', new Uint8Array(200 * 1024 + 1).fill(1))).status).toBe(400);
    expect((await upload('light', new Uint8Array())).status).toBe(400);
    expect((await serve('light')).status).toBe(404);
  });

  it('a removed logo is gone from the page and from its address', async () => {
    await upload('light', PNG);
    const after = await removeLogo(new NextRequest(`${BASE}/logo/light`), of('light'));
    expect((await after.json()).logos.light).toBeNull();
    expect((await serve('light')).status).toBe(404);
  });

  it('there are two themes and no others', async () => {
    expect((await upload('sepia', PNG)).status).toBe(404);
    expect((await serve('sepia')).status).toBe(404);
  });

  it('only an administrator changes any of it', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await say({ buttonText: 'SSO' })).status).toBe(401);
    expect((await upload('light', PNG)).status).toBe(401);
    expect((await removeLogo(new NextRequest(`${BASE}/logo/light`), of('light'))).status).toBe(401);
    expect(await getSignInBranding()).toEqual({
      buttonText: '',
      logos: { light: null, dark: null },
    });
  });
});
