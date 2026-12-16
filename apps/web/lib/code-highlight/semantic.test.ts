import type { VsCodeTheme } from '@renkei/user-prefs/prefs';
import { semanticRules } from './semantic';

const theme = (
  tokenColors: VsCodeTheme['tokenColors'],
  semanticTokenColors: VsCodeTheme['semanticTokenColors'] = {}
): VsCodeTheme => ({ type: 'dark', colors: {}, tokenColors, semanticTokenColors });

const rule = (rules: ReturnType<typeof semanticRules>, token: string) =>
  rules.find((entry) => entry.token === token);

describe('a theme’s colours for a language server’s tokens', () => {
  it('draws a function in the colour the theme gives a function’s name', () => {
    const rules = semanticRules(
      theme([
        {
          scope: ['entity.name.function', 'support.function'],
          settings: { foreground: '#dcdcaa' },
        },
      ])
    );
    expect(rule(rules, 'function')).toEqual({ token: 'function', foreground: '#dcdcaa' });
    // why: a method is a function where the theme says nothing narrower.
    expect(rule(rules, 'method')?.foreground).toBe('#dcdcaa');
  });

  it('takes the theme’s most specific rule for a scope, the later of two equals', () => {
    const rules = semanticRules(
      theme([
        { scope: 'entity.name', settings: { foreground: '#111111' } },
        { scope: 'entity.name.type', settings: { foreground: '#222222' } },
        { scope: 'entity.name.type.class', settings: { foreground: '#333333' } },
        { scope: 'entity.name.type', settings: { foreground: '#444444' } },
      ])
    );
    expect(rule(rules, 'class')?.foreground).toBe('#333333');
    expect(rule(rules, 'interface')?.foreground).toBe('#444444');
    expect(rule(rules, 'namespace')?.foreground).toBe('#111111');
  });

  it('reads scopes written as one comma-separated string', () => {
    const rules = semanticRules(
      theme([{ scope: 'comment, string.quoted', settings: { foreground: '#6a9955' } }])
    );
    expect(rule(rules, 'comment')?.foreground).toBe('#6a9955');
    // why: `string.quoted` is narrower than a plain string, so it does not
    // colour one.
    expect(rule(rules, 'string')).toBeUndefined();
  });

  it('does not hold a lone token to a rule that names its parents', () => {
    const rules = semanticRules(
      theme([{ scope: 'source.ts variable.parameter', settings: { foreground: '#9cdcfe' } }])
    );
    expect(rule(rules, 'parameter')).toBeUndefined();
  });

  it('carries a font style with or without a colour', () => {
    const rules = semanticRules(
      theme([
        { scope: 'comment', settings: { foreground: '#6a9955', fontStyle: 'italic' } },
        { scope: 'variable.other.constant', settings: { fontStyle: 'bold' } },
      ])
    );
    expect(rule(rules, 'comment')).toEqual({
      token: 'comment',
      foreground: '#6a9955',
      fontStyle: 'italic',
    });
    expect(rule(rules, 'variable.readonly')).toEqual({
      token: 'variable.readonly',
      fontStyle: 'bold',
    });
  });

  it('lets the theme’s own semantic colours win over its token colours', () => {
    const rules = semanticRules(
      theme([{ scope: 'entity.name.function', settings: { foreground: '#dcdcaa' } }], {
        function: '#ff0000',
        'variable.readonly': { foreground: '#00ff00', italic: true },
        newOperator: '#c586c0',
      })
    );
    expect(rule(rules, 'function')?.foreground).toBe('#ff0000');
    expect(rule(rules, 'variable.readonly')).toEqual({
      token: 'variable.readonly',
      foreground: '#00ff00',
      fontStyle: 'italic',
    });
    expect(rule(rules, 'newOperator')?.foreground).toBe('#c586c0');
  });

  it('leaves out a semantic selector for one language or with a wildcard', () => {
    const rules = semanticRules(
      theme([{ scope: 'comment', settings: { foreground: '#6a9955' } }], {
        '*.declaration': '#ff0000',
        'function:rust': '#00ff00',
        'variable.readonly.local': '#0000ff',
      })
    );
    expect(rules.map((entry) => entry.token)).toEqual(['comment']);
  });

  it('has no rule for a token the theme says nothing about', () => {
    expect(
      semanticRules(theme([{ scope: 'string', settings: { foreground: '#ce9178' } }]))
    ).toEqual([{ token: 'string', foreground: '#ce9178' }]);
  });
});
