/**
 * The setup form's view of the powerbi_ tools against the two things it
 * must agree with: the registration gate (a tool left on is never asked
 * for less than the gate checks) and the real registration (every tool
 * registered is listed, with a group the form draws).
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));

import { powerbiScopeFor } from '@/lib/mcp-tools/powerbi/scopes';
import { listPowerBiTools } from '@/lib/powerbi-tool-list';
import {
  POWERBI_TOOL_GROUPS,
  powerbiCeilingFor,
  powerbiToolDefaultOn,
  powerbiToolGroup,
  powerbiToolScopes,
  shortPowerBiScope,
} from './powerbi-tools';

describe('the Power BI tools as setup lists them', () => {
  it('lists every registered tool once, with what it does, under a group the form draws', async () => {
    const tools = await listPowerBiTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('powerbi_get_report_layout');
    expect(names).toContain('powerbi_show_visual');
    expect(new Set(names).size).toBe(names.length);
    const groups = new Set(POWERBI_TOOL_GROUPS.map((group) => group.id));
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(groups.has(tool.group)).toBe(true);
    }
  });

  it('asks for at least the scopes the registration gate checks, for every tool', async () => {
    for (const tool of await listPowerBiTools()) {
      const asked = new Set(powerbiToolScopes(tool.name).map(shortPowerBiScope));
      for (const needed of powerbiScopeFor(tool.name)) expect(asked.has(needed)).toBe(true);
    }
  });

  it('starts the data tools off and the rest on', () => {
    expect(powerbiToolDefaultOn('powerbi_query_semantic_model')).toBe(false);
    expect(powerbiToolDefaultOn('powerbi_list_reports')).toBe(true);
    expect(powerbiToolDefaultOn('powerbi_check_access')).toBe(true);
  });

  it('places a tool nobody mapped with the data tools', () => {
    expect(powerbiToolGroup('powerbi_something_new')).toBe('models');
    expect(powerbiToolScopes('powerbi_something_new').map(shortPowerBiScope)).toContain(
      'Dataset.Read.All'
    );
  });

  it('builds a ceiling from the tools left on: their scopes once, and sign-in', () => {
    expect(powerbiCeilingFor(['powerbi_list_apps', 'powerbi_get_app']).split(' ')).toEqual([
      'https://analysis.windows.net/powerbi/api/App.Read.All',
      'https://analysis.windows.net/powerbi/api/Report.Read.All',
      'https://analysis.windows.net/powerbi/api/Dashboard.Read.All',
      'openid',
      'profile',
      'email',
      'offline_access',
    ]);
    expect(powerbiCeilingFor([])).toBe('openid profile email offline_access');
  });
});
