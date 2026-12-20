/**
 * The organization's app themes route, on a test database: the themes,
 * fonts and spacings the migration seeds, a save read back, a refused save leaving the
 * setting as it was, and the theme a person with no pick is then shown.
 * The screen's rules are components/app-themes-editor.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import { getOrgAppThemes, resolveAppTheme, type OrgAppThemes } from '@renkei/user-prefs';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const request = (method: string, body?: unknown) =>
  new NextRequest('http://test.local/api/admin/app-themes', {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function seeded(): Promise<OrgAppThemes> {
  return (await GET(request('GET'))).json();
}

useTestDataStore();

beforeEach(() => {
  mockCheckAccess.mockResolvedValue({ subject: 'op-1', roles: ['renkei-operator'] });
  recordAuditEvent.mockClear();
});

describe('the organization’s app themes', () => {
  it('are for operators only', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await PUT(request('PUT', {}))).status).toBe(401);
  });

  it('start as the seven seeded themes, Renkei the default', async () => {
    const org = await seeded();
    expect(org.themes).toHaveLength(7);
    expect(org.default).toBe('renkei');
    expect(org.fonts.map((font) => font.id)).toContain(org.defaultFont);
    expect(org.densities.map((density) => density.id)).toContain(org.defaultDensity);
  });

  it('a save is read back, recorded, and what a person with no pick is shown', async () => {
    const org = await seeded();
    const [renkei, slate] = org.themes;
    const kept = {
      ...org,
      themes: [renkei, { ...slate, name: 'House style' }],
      default: 'slate',
      defaultFont: 'geist',
    };
    const saved = await PUT(request('PUT', kept));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(kept);
    expect(await getOrgAppThemes({ fresh: true })).toEqual(kept);
    expect(resolveAppTheme(await getOrgAppThemes(), null)?.name).toBe('House style');
    // Someone who had picked a theme that is now gone follows the default.
    expect(resolveAppTheme(await getOrgAppThemes(), 'plum')?.name).toBe('House style');
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'settings.updated',
        targetLabel: 'app themes',
        details: {
          changed: expect.objectContaining({
            themes: ['Renkei', 'House style'],
            default: 'slate',
            defaultFont: 'geist',
          }),
        },
      })
    );
  });

  it('a theme that is hard to read is refused with why, and nothing is saved', async () => {
    const org = await seeded();
    const [renkei] = org.themes;
    const faint = {
      ...renkei,
      id: 'faint',
      name: 'Faint',
      light: { ...renkei?.light, text: '#cccccc' },
    };
    const refused = await PUT(request('PUT', { ...org, themes: [renkei, faint] }));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error:
        '“Faint” is hard to read. light: the page’s own text on the page has a contrast of 1.6; it needs 7.',
    });
    expect((await getOrgAppThemes({ fresh: true })).themes).toHaveLength(7);
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('no themes, a default that is not one of them, or a body that is not JSON is refused', async () => {
    const org = await seeded();
    expect((await PUT(request('PUT', { ...org, themes: [], default: null }))).status).toBe(400);
    expect((await PUT(request('PUT', { ...org, fonts: [] }))).status).toBe(400);
    expect((await PUT(request('PUT', { ...org, defaultDensity: 'gone' }))).status).toBe(400);
    expect((await PUT(request('PUT', { ...org, default: 'gone' }))).status).toBe(400);
    expect((await PUT(request('PUT'))).status).toBe(400);
    expect((await getOrgAppThemes({ fresh: true })).default).toBe('renkei');
  });
});
