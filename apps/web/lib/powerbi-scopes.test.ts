/**
 * The Power BI scope catalog: every option names Power BI's own delegated
 * permissions qualified by its resource (a Power BI token cannot carry a
 * Graph scope), nothing asked for writes except the one Power BI demands to
 * export a report's file, and reading a model's data starts off.
 */

import {
  DEFAULT_POWERBI_SCOPES,
  POWERBI_REQUIRED_SCOPES,
  POWERBI_SCOPE_GROUPS,
  POWERBI_SCOPE_OPTIONS,
  powerbiScope,
  shortPowerBiScope,
} from './powerbi-scopes';

describe('POWERBI_SCOPE_OPTIONS', () => {
  it('names only resource-qualified Power BI permissions, each in a known group', () => {
    const groups = new Set(POWERBI_SCOPE_GROUPS.map((group) => group.id));
    for (const option of POWERBI_SCOPE_OPTIONS) {
      expect(groups.has(option.group)).toBe(true);
      for (const scope of option.scopes) {
        expect(scope).toMatch(
          /^https:\/\/analysis\.windows\.net\/powerbi\/api\/[A-Z][A-Za-z]+(\.[A-Za-z]+)+$/
        );
      }
    }
  });

  it('asks to write nothing but the report export Power BI will not serve read-only', () => {
    const writes = POWERBI_SCOPE_OPTIONS.flatMap((option) => option.scopes).filter((scope) =>
      scope.includes('ReadWrite')
    );
    expect([...new Set(writes)]).toEqual([powerbiScope('Report.ReadWrite.All')]);
  });

  it('leaves reading a model’s data off until an org admin ticks it', () => {
    const scopes = DEFAULT_POWERBI_SCOPES.split(' ');
    expect(scopes).not.toContain(powerbiScope('Dataset.Read.All'));
    expect(scopes).toContain(powerbiScope('Report.Read.All'));
    expect(scopes).toContain(powerbiScope('Dashboard.Read.All'));
    expect(scopes).toContain(powerbiScope('App.Read.All'));
  });

  it('defaults to the identity scopes too, each scope once, and nothing of Graph', () => {
    const scopes = DEFAULT_POWERBI_SCOPES.split(' ');
    expect(new Set(scopes).size).toBe(scopes.length);
    for (const required of POWERBI_REQUIRED_SCOPES) expect(scopes).toContain(required);
    expect(scopes).not.toContain('User.Read');
  });

  it('compares a token’s short scope names with the requested ones', () => {
    expect(shortPowerBiScope(powerbiScope('Report.Read.All'))).toBe('Report.Read.All');
    expect(shortPowerBiScope('Report.Read.All')).toBe('Report.Read.All');
  });
});
