'use client';

/**
 * Monaco coloured by the app's one highlighter
 * (lib/code-highlight/highlighter.ts): its tokenizers are the TextMate
 * grammars the chat's code blocks are coloured with, and its themes are
 * the same VS Code themes, so a file in the editor and the same code
 * quoted in a reply read alike. Monaco's own Monarch tokenizers are
 * replaced for every language the highlighter has a grammar for.
 *
 * Monaco colours a token by its name, looked up in the theme's rules; a
 * TextMate grammar answers with a colour already resolved against the
 * highlighter's current theme. The bridge between the two: a token is
 * named after its colour and font style (`tm-0000ff-1`), and each theme
 * given to Monaco carries a rule for every colour it has. So the
 * highlighter's current theme and Monaco's must be the same one —
 * `applyTextmateTheme` sets both, and has every open file tokenized again
 * when the theme changes. Monaco draws one theme at a time, page-wide.
 *
 * A theme also carries rules for the tokens a language server reports
 * (lib/code-highlight/semantic.ts), which Monaco matches by token type.
 */

import type * as Monaco from 'monaco-editor';
import { EncodedTokenMetadata, INITIAL, type StateStack } from '@shikijs/vscode-textmate';
import type { CodeScheme, ResolvedCodeTheme } from '@renkei/user-prefs/prefs';
import {
  codeGrammar,
  loadedTheme,
  loadGrammar,
  readyGrammarList,
  startedHighlighter,
  themeSource,
} from '@/lib/code-highlight/highlighter';
import { semanticRules } from '@/lib/code-highlight/semantic';

/** A line longer than this is left plain: one minified line can cost seconds. */
const MAX_LINE = 20_000;
const LINE_TIME_LIMIT_MS = 500;

/** Bold, italic, underline and strikethrough, by the bit a grammar's answer sets for each. */
const FONT_BITS: readonly [number, string][] = [
  [1, 'italic'],
  [2, 'bold'],
  [4, 'underline'],
  [8, 'strikethrough'],
];

const fontStyleOf = (bits: number) =>
  FONT_BITS.filter(([bit]) => bits & bit)
    .map(([, name]) => name)
    .join(' ');

/** `#RGB`, `#rrggbbaa` and the rest as the six or eight lower-case digits Monaco's rules take. */
function bare(color: string): string {
  const digits = color.replace(/^#/, '').toLowerCase();
  return digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
}

const tokenName = (color: string, fontBits: number) => `tm-${bare(color)}-${fontBits}`;

class LineState implements Monaco.languages.IState {
  constructor(readonly stack: StateStack) {}
  clone(): LineState {
    return new LineState(this.stack);
  }
  equals(other: Monaco.languages.IState): boolean {
    return other instanceof LineState && other.stack === this.stack;
  }
}

/** The colours of the highlighter's current theme, by the index a grammar's answer carries. */
let colorMap: string[] = [];

function tokensProvider(
  grammar: ReturnType<Awaited<ReturnType<typeof startedHighlighter>>['getLanguage']>
): Monaco.languages.TokensProvider {
  return {
    getInitialState: () => new LineState(INITIAL),
    tokenize(line, state) {
      const stack = state instanceof LineState ? state.stack : INITIAL;
      if (line.length >= MAX_LINE) {
        return { endState: new LineState(stack), tokens: [{ startIndex: 0, scopes: '' }] };
      }
      const result = grammar.tokenizeLine2(line, stack, LINE_TIME_LIMIT_MS);
      const tokens: Monaco.languages.IToken[] = [];
      for (let index = 0; index < result.tokens.length; index += 2) {
        const metadata = result.tokens[index + 1];
        const color = colorMap[EncodedTokenMetadata.getForeground(metadata)];
        tokens.push({
          startIndex: result.tokens[index],
          scopes: color ? tokenName(color, EncodedTokenMetadata.getFontStyle(metadata)) : '',
        });
      }
      return { endState: new LineState(result.ruleStack), tokens };
    },
  };
}

/** Monaco language id → the grammar that colours it, for the languages the highlighter has. */
const grammarOf = new Map<string, string>();

/**
 * Every Monaco language the highlighter has a grammar for is given it in
 * place of Monaco's own tokenizer. The grammar is fetched when Monaco
 * first meets a file in the language, as Monaco's own would be.
 */
export function registerTextmateLanguages(
  monaco: typeof Monaco,
  aliases: Readonly<Record<string, string>>
): void {
  const ids = new Map(
    monaco.languages.getLanguages().map((language) => [language.id, language.id])
  );
  // The pane's own ids for TypeScript and JavaScript (pane-languages.ts).
  for (const [language, id] of Object.entries(aliases)) ids.set(id, language);
  for (const [id, language] of ids) {
    const grammar = codeGrammar(language);
    if (!grammar) continue;
    grammarOf.set(id, grammar);
    monaco.languages.registerTokensProviderFactory(id, {
      create: async () => {
        await loadGrammar(grammar);
        return tokensProvider((await startedHighlighter()).getLanguage(grammar));
      },
    });
  }
}

/** A pick as a Monaco theme's name, which takes letters, digits and hyphens. */
export function monacoThemeName(ref: string): string {
  return `renkei-${ref.replace(/[^a-zA-Z0-9]/g, '-')}`;
}

const defined = new Set<string>();

/**
 * A loaded theme, defined in Monaco under its pick's name: the theme's
 * editor colours, a rule for each of its token colours in each font
 * style, and its rules for semantic tokens. Null while the theme loads.
 */
export function defineTextmateTheme(
  monaco: typeof Monaco,
  resolved: ResolvedCodeTheme,
  scheme: CodeScheme
): string | null {
  const theme = loadedTheme(resolved, scheme);
  if (!theme) return null;
  const name = monacoThemeName(theme.name);
  if (defined.has(name)) return name;
  const source = themeSource(theme.name);
  const colors = new Set<string>([theme.fg]);
  for (const entry of theme.settings) {
    if (entry.settings.foreground) colors.add(entry.settings.foreground);
  }
  const rules: Monaco.editor.ITokenThemeRule[] = [];
  for (const color of colors) {
    for (let bits = 0; bits < 16; bits++) {
      rules.push({
        token: tokenName(color, bits),
        foreground: bare(color),
        ...(bits ? { fontStyle: fontStyleOf(bits) } : {}),
      });
    }
  }
  for (const rule of source ? semanticRules(source) : []) {
    rules.push({
      token: rule.token,
      ...(rule.foreground ? { foreground: bare(rule.foreground) } : {}),
      ...(rule.fontStyle !== undefined ? { fontStyle: rule.fontStyle } : {}),
    });
  }
  monaco.editor.defineTheme(name, {
    base: scheme === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules,
    colors: { 'editor.background': theme.bg, 'editor.foreground': theme.fg },
  });
  defined.add(name);
  return name;
}

/** The theme the highlighter last resolved colours against, by the highlighter's name for it. */
let current: string | null = null;

/**
 * Make a defined theme the one tokens are coloured against, and have
 * every open file tokenized again: the tokens Monaco holds are named
 * after the last theme's colours. Monaco itself is given the theme by
 * the editor's `theme` prop.
 */
export async function applyTextmateTheme(
  monaco: typeof Monaco,
  resolved: ResolvedCodeTheme,
  scheme: CodeScheme
): Promise<void> {
  const theme = loadedTheme(resolved, scheme);
  if (!theme || current === theme.name) return;
  const highlighter = await startedHighlighter();
  current = theme.name;
  colorMap = highlighter.setTheme(theme.name).colorMap;
  const ready = new Set(readyGrammarList());
  for (const [id, grammar] of grammarOf) {
    if (!ready.has(grammar)) continue;
    monaco.languages.setTokensProvider(id, tokensProvider(highlighter.getLanguage(grammar)));
  }
}
