/**
 * The organization's code themes route, on the memory store: what an
 * organization has before anyone saved (the built-in pair, as the
 * migration seeds it), a save read back, a refused save leaving the
 * setting as it was, and what a person with no pick is then drawn in.
 * The editor's rules are components/code-themes-editor.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import {
  BUILT_IN_CODE_THEMES,
  DEFAULT_ORG_CODE_THEMES,
  DEFAULT_THEME_PREFS,
  codeColorsByExtension,
  getOrgCodeThemes,
  resolveCodeTheme,
} from '@renkei/user-prefs';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const request = (method: string, body?: unknown) =>
  new NextRequest('http://test.local/api/admin/code-themes', {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const paper = {
  id: 'paper',
  name: 'Paper',
  scheme: 'light',
  colors: { ...BUILT_IN_CODE_THEMES.light.colors, booleans: '#123456' },
};

beforeEach(() => {
  registerDataStore(createMemoryDataStore());
  mockCheckAccess.mockResolvedValue({ subject: 'op-1', roles: ['renkei-operator'] });
  recordAuditEvent.mockClear();
});
afterEach(() => resetDataStore());

describe('the organization’s code themes', () => {
  it('are the two built-in themes, each its scheme’s default, before anyone saves', async () => {
    const response = await GET(request('GET'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(DEFAULT_ORG_CODE_THEMES);
  });

  it('a save replaces the list and the defaults, and is audited', async () => {
    const setting = {
      themes: [...DEFAULT_ORG_CODE_THEMES.themes, paper],
      light: 'paper',
      dark: 'renkei-dark',
      byExtension: [{ extensions: ['sql', 'ddl'], light: 'renkei-light', dark: null }],
    };
    const response = await PUT(request('PUT', setting));
    expect(response.status).toBe(200);
    expect(await (await GET(request('GET'))).json()).toEqual(setting);
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'settings.updated', targetLabel: 'code themes' })
    );
    // Someone who picked nothing is now drawn in the organization's default.
    const org = await getOrgCodeThemes({ fresh: true });
    expect(resolveCodeTheme('light', DEFAULT_THEME_PREFS, org).colors.booleans).toBe('#123456');
    // And the rule by extension draws those files in its theme for everyone.
    expect(codeColorsByExtension(DEFAULT_THEME_PREFS, org).map((entry) => entry.extension)).toEqual(
      ['ddl', 'sql']
    );
  });

  it('a list an administrator emptied stays empty, and code falls back to the built-in themes', async () => {
    await PUT(request('PUT', { themes: [], light: null, dark: null }));
    const org = await getOrgCodeThemes({ fresh: true });
    expect(org).toEqual({ themes: [], light: null, dark: null, byExtension: [] });
    expect(resolveCodeTheme('dark', DEFAULT_THEME_PREFS, org)).toEqual(BUILT_IN_CODE_THEMES.dark);
  });

  it('a refused save says why and leaves the setting as it was', async () => {
    const response = await PUT(
      request('PUT', { themes: [{ ...paper, colors: { strings: 'red' } }], light: 'paper' })
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/#rrggbb/);
    expect(await getOrgCodeThemes({ fresh: true })).toEqual(DEFAULT_ORG_CODE_THEMES);
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('is an operator’s to read and to save', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await PUT(request('PUT', { themes: [] }))).status).toBe(401);
  });
});
