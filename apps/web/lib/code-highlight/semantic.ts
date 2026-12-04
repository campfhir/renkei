/**
 * A VS Code theme's colours for the tokens a language server reports
 * (LSP semantic tokens: `function`, `class`, `variable.readonly`), as
 * VS Code finds them: the theme's own `semanticTokenColors` where it
 * names the token, else the colour its `tokenColors` give the TextMate
 * scope VS Code maps that token to. So a name the server classifies is
 * drawn in the colour the theme gives the same thing from the grammar,
 * and a file reads the same before and after its server has spoken.
 * Pure: Monaco's theme is built from the answer (lib/monaco/textmate.ts).
 */

import type { VsCodeSemanticStyle, VsCodeTheme } from '@renkei/user-prefs/prefs';

/** A token type, or `type.modifier`, and the scopes VS Code falls back to for it, nearest first. */
const SEMANTIC_SCOPES: readonly (readonly [string, readonly string[]])[] = [
  ['comment', ['comment']],
  ['string', ['string']],
  ['keyword', ['keyword.control']],
  ['number', ['constant.numeric']],
  ['regexp', ['constant.regexp']],
  ['operator', ['keyword.operator']],
  ['namespace', ['entity.name.namespace']],
  ['type', ['entity.name.type', 'support.type']],
  ['struct', ['entity.name.type.struct']],
  ['class', ['entity.name.type.class', 'entity.name.type']],
  ['interface', ['entity.name.type.interface', 'entity.name.type']],
  ['enum', ['entity.name.type.enum', 'entity.name.type']],
  ['typeParameter', ['entity.name.type.parameter', 'entity.name.type']],
  ['function', ['entity.name.function', 'support.function']],
  ['method', ['entity.name.function.member', 'entity.name.function', 'support.function']],
  ['macro', ['entity.name.function.preprocessor', 'entity.name.function']],
  ['decorator', ['entity.name.decorator', 'entity.name.function']],
  ['variable', ['variable.other.readwrite', 'entity.name.variable', 'variable']],
  ['variable.readonly', ['variable.other.constant']],
  ['parameter', ['variable.parameter']],
  ['property', ['variable.other.property', 'variable']],
  ['property.readonly', ['variable.other.constant.property']],
  ['enumMember', ['variable.other.enummember']],
  ['event', ['variable.other.event']],
];

export interface SemanticRule {
  /** The token type, with a modifier after a dot where the rule is for one. */
  token: string;
  /** `#rrggbb`, as the theme wrote it. */
  foreground?: string;
  /** `italic bold underline strikethrough`, any of them. */
  fontStyle?: string;
}

/**
 * How well a theme's scope selector fits a scope: the length of the
 * selector when it is the scope or a dot-prefix of it, else nothing. A
 * selector that names parents (`source.ts meta.function`) is not one a
 * lone token type can be held to.
 */
function fit(selector: string, scope: string): number {
  const name = selector.trim();
  if (!name || name.includes(' ')) return 0;
  return scope === name || scope.startsWith(`${name}.`) ? name.length : 0;
}

/** The style a theme's token colours give one scope: its most specific rule, the later of equals. */
function scopeStyle(theme: VsCodeTheme, scope: string): SemanticRule | null {
  let best = 0;
  let style: SemanticRule | null = null;
  for (const entry of theme.tokenColors) {
    const selectors =
      entry.scope === undefined
        ? []
        : (Array.isArray(entry.scope) ? entry.scope : entry.scope.split(',')).flatMap((scopes) =>
            scopes.split(',')
          );
    const fits = Math.max(0, ...selectors.map((selector) => fit(selector, scope)));
    if (fits === 0 || fits < best) continue;
    best = fits;
    style = {
      token: '',
      ...(entry.settings.foreground ? { foreground: entry.settings.foreground } : {}),
      ...(entry.settings.fontStyle !== undefined ? { fontStyle: entry.settings.fontStyle } : {}),
    };
  }
  return style;
}

function ownStyle(style: VsCodeSemanticStyle): Omit<SemanticRule, 'token'> {
  if (typeof style === 'string') return { foreground: style };
  const fonts = [
    ...(style.fontStyle ? style.fontStyle.split(/\s+/) : []),
    ...(style.italic ? ['italic'] : []),
    ...(style.bold ? ['bold'] : []),
  ];
  return {
    ...(style.foreground ? { foreground: style.foreground } : {}),
    ...(fonts.length > 0 ? { fontStyle: [...new Set(fonts)].join(' ') } : {}),
  };
}

/**
 * The theme's rules for semantic tokens: one per token type it colours.
 * A selector in `semanticTokenColors` for a type alone or a type with one
 * modifier (`variable.readonly`) is taken as written; one that names a
 * language (`*.declaration:rust`) or a wildcard is VS Code's to apply and
 * is left out.
 */
export function semanticRules(theme: VsCodeTheme): SemanticRule[] {
  const rules = new Map<string, SemanticRule>();
  for (const [token, scopes] of SEMANTIC_SCOPES) {
    for (const scope of scopes) {
      const style = scopeStyle(theme, scope);
      if (style?.foreground || style?.fontStyle) {
        rules.set(token, { ...style, token });
        break;
      }
    }
  }
  for (const [selector, style] of Object.entries(theme.semanticTokenColors)) {
    if (!/^[a-zA-Z]+(\.[a-zA-Z]+)?$/.test(selector)) continue;
    const own = ownStyle(style);
    if (own.foreground || own.fontStyle) rules.set(selector, { ...own, token: selector });
  }
  return [...rules.values()];
}
