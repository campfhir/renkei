/**
 * The organization's code themes route, on the memory store: what an
 * organization has before anyone saved (no themes of its own, the app's
 * defaults), a save read back, a refused save leaving the setting as it
 * was, and what a person with no pick is then drawn in. The screen's
 * rules are components/code-themes-editor.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import {
  DEFAULT_CODE_THEME,
  DEFAULT_ORG_CODE_THEMES,
  DEFAULT_THEME_PREFS,
  getOrgCodeThemes,
  pageCodeThemes,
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

/** An imported VS Code theme, as the screen sends one. */
const paper = {
  id: 'paper',
  name: 'Paper',
  scheme: 'light',
  theme: {
    type: 'light',
    colors: { 'editor.background': '#fdf6e3', 'editor.foreground': '#333333' },
    tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
    semanticTokenColors: {},
  },
};

beforeEach(() => {
  registerDataStore(createMemoryDataStore());
  mockCheckAccess.mockResolvedValue({ subject: 'op-1', roles: ['renkei-operator'] });
  recordAuditEvent.mockClear();
});
afterEach(() => resetDataStore());

describe('the organization’s code themes', () => {
  it('are none of its own and the app’s defaults before anyone saves', async () => {
    const response = await GET(request('GET'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(DEFAULT_ORG_CODE_THEMES);
  });

  it('a save replaces the themes, the defaults and the rules, and is audited', async () => {
    const setting = {
      themes: [paper],
      light: 'org:paper',
      dark: 'builtin:dracula',
      byExtension: [{ extensions: ['sql', 'ddl'], light: 'builtin:github-light', dark: null }],
    };
    const response = await PUT(request('PUT', setting));
    expect(response.status).toBe(200);
    expect(await (await GET(request('GET'))).json()).toEqual(setting);
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'settings.updated', targetLabel: 'code themes' })
    );
    // Someone who picked nothing is now drawn in the organization's defaults.
    const org = await getOrgCodeThemes({ fresh: true });
    expect(resolveCodeTheme('light', DEFAULT_THEME_PREFS, org)).toEqual({
      ref: 'org:paper',
      theme: paper.theme,
    });
    expect(resolveCodeTheme('dark', DEFAULT_THEME_PREFS, org).ref).toBe('builtin:dracula');
    // And the rule by extension draws those files in its theme for everyone.
    expect(
      pageCodeThemes(DEFAULT_THEME_PREFS, org).byExtension.map((entry) => entry.extension)
    ).toEqual(['ddl', 'sql']);
  });

  it('a setting saved back to nothing draws code in the app’s defaults', async () => {
    await PUT(request('PUT', { themes: [], light: null, dark: null }));
    const org = await getOrgCodeThemes({ fresh: true });
    expect(org).toEqual({ themes: [], light: null, dark: null, byExtension: [] });
    expect(resolveCodeTheme('dark', DEFAULT_THEME_PREFS, org).ref).toBe(DEFAULT_CODE_THEME.dark);
  });

  it('a refused save says why and leaves the setting as it was', async () => {
    const notATheme = await PUT(
      request('PUT', { themes: [{ ...paper, theme: { colors: {} } }], light: 'org:paper' })
    );
    expect(notATheme.status).toBe(400);
    expect((await notATheme.json()).error).toMatch(/VS Code theme/);
    // A predefined theme has to be one the app has, for that scheme.
    const unknown = await PUT(request('PUT', { themes: [], light: 'builtin:no-such-theme' }));
    expect(unknown.status).toBe(400);
    const wrongScheme = await PUT(request('PUT', { themes: [], light: 'builtin:dracula' }));
    expect(wrongScheme.status).toBe(400);
    expect(await getOrgCodeThemes({ fresh: true })).toEqual(DEFAULT_ORG_CODE_THEMES);
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('is an operator’s to read and to save', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET(request('GET'))).status).toBe(401);
    expect((await PUT(request('PUT', { themes: [] }))).status).toBe(401);
  });
});
