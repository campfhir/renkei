'use client';

/**
 * Monaco, SELF-HOSTED and configured once for the whole app.
 * `@monaco-editor/react` fetches from a CDN by default, which would put
 * a page behind a third-party request and break entirely in an
 * air-gapped install; `loader.config({ monaco })` points it at the
 * bundled copy instead.
 *
 * Only two workers are loaded — the editor's own and the TypeScript one
 * (the admin script editor's language service). Monaco ships six more
 * (JSON, CSS, HTML…) that nothing here has a use for, and each is a real
 * download. The code pane colours every file with the tokenizers, and
 * gets its language intelligence from a language server on the sandbox
 * worker (lib/lsp) rather than from Monaco's own worker, which knows
 * one file at a time; `PANE_LANGUAGE_ALIASES` keeps that worker off the
 * pane's models altogether.
 *
 * Two themes are defined here, `renkei-light` and `renkei-dark`: Monaco's
 * own `vs` and `vs-dark` with the token colours of the code theme this
 * person sees on a light and on a dark page (lib/code-theme-colors.ts,
 * the same themes the chat's code blocks are drawn in), so a file in the
 * pane and the same code quoted in a reply read alike. Monaco takes
 * literal colours, not CSS variables, so the themes are defined again
 * when the person's theme changes. An extension that is drawn in a theme
 * of its own gets a pair of its own beside them (`monacoThemeFor`), and
 * the editor is given the one for the file it shows (use-theme.ts).
 */

import { loader } from '@monaco-editor/react';
import * as monacoEditor from 'monaco-editor';
import { codeExtensionOf, type CodeColors } from '@renkei/user-prefs/prefs';
import { codeThemeColors, onCodeThemeColors } from '@/lib/code-theme-colors';
import { PANE_LANGUAGE_ALIASES } from './pane-languages';
// monaco-editor 0.56 reorganized its ESM entry points behind an exports
// map: `monaco-editor/<path>` resolves to `esm/vs/<path>`, and the deep
// `monaco-editor/esm/vs/…` form no longer does. Language definitions live
// under languages/definitions, the language workers under
// languages/features.
import {
  conf as typescriptConf,
  language as typescriptLanguage,
} from 'monaco-editor/languages/definitions/typescript/typescript.js';
import {
  conf as javascriptConf,
  language as javascriptLanguage,
} from 'monaco-editor/languages/definitions/javascript/javascript.js';

export const MONACO_THEME = { light: 'renkei-light', dark: 'renkei-dark' } as const;

/** The page behind the code, which a theme does not change. */
const SURFACE = {
  light: { foreground: '#171717', background: '#ffffff' },
  dark: { foreground: '#ededed', background: '#0a0a0a' },
} as const;

/** A theme's colour as Monaco's token rules want it: hex without the `#`. */
const bare = (color: string) => color.replace(/^#/, '');

/**
 * Monarch token names, by the role they play — a prefix matches every
 * token under it, and a `.<language>` suffix narrows one to a language
 * whose tokenizer names things unusually (YAML keys are `type`; JSON's
 * true/false/null are `keyword`).
 */
function themeRules(colors: CodeColors): monacoEditor.editor.ITokenThemeRule[] {
  const c = {
    comment: bare(colors.comments),
    keyword: bare(colors.keywords),
    type: bare(colors.types),
    title: bare(colors.functions),
    string: bare(colors.strings),
    number: bare(colors.numbers),
    boolean: bare(colors.booleans),
    key: bare(colors.properties),
    variable: bare(colors.identifiers),
    punctuation: bare(colors.punctuation),
    invalid: bare(colors.deletions),
  };
  return [
    { token: 'comment', foreground: c.comment, fontStyle: 'italic' },
    { token: 'keyword', foreground: c.keyword },
    { token: 'keyword.json', foreground: c.boolean },
    { token: 'metatag', foreground: c.keyword },
    { token: 'annotation', foreground: c.key },
    { token: 'type', foreground: c.type },
    { token: 'type.yaml', foreground: c.key },
    { token: 'namespace', foreground: c.type },
    { token: 'predefined', foreground: c.type },
    { token: 'string', foreground: c.string },
    { token: 'string.key', foreground: c.key },
    { token: 'string.escape', foreground: c.number },
    { token: 'regexp', foreground: c.string },
    { token: 'attribute.value', foreground: c.string },
    { token: 'attribute.name', foreground: c.key },
    { token: 'key', foreground: c.key },
    { token: 'number', foreground: c.number },
    { token: 'constant', foreground: c.boolean },
    { token: 'tag', foreground: c.title },
    { token: 'variable', foreground: c.variable },
    { token: 'delimiter', foreground: c.punctuation },
    { token: 'operator', foreground: c.punctuation },
    { token: 'invalid', foreground: c.invalid },
    { token: 'strong', fontStyle: 'bold' },
    { token: 'emphasis', fontStyle: 'italic' },
    // Semantic tokens, when a language server supplies them (lib/lsp):
    // Monaco matches `<type>.<modifiers…>` against these, so a prefix
    // covers every modifier. Named things fall into the same few
    // colours as the tokenizer's, so a file reads the same before and
    // after its server has spoken.
    { token: 'function', foreground: c.title },
    { token: 'method', foreground: c.title },
    { token: 'class', foreground: c.type },
    { token: 'interface', foreground: c.type },
    { token: 'enum', foreground: c.type },
    { token: 'struct', foreground: c.type },
    { token: 'typeParameter', foreground: c.type },
    { token: 'property', foreground: c.key },
    { token: 'enumMember', foreground: c.boolean },
    { token: 'variable.readonly', foreground: c.boolean },
    { token: 'parameter', foreground: c.variable },
    { token: 'macro', foreground: c.keyword },
    { token: 'decorator', foreground: c.key },
  ];
}

function defineTheme(name: string, scheme: 'light' | 'dark', colors: CodeColors): void {
  monacoEditor.editor.defineTheme(name, {
    base: scheme === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: themeRules(colors),
    colors: {
      'editor.foreground': SURFACE[scheme].foreground,
      'editor.background': SURFACE[scheme].background,
    },
  });
}

/**
 * The theme's name for one extension. Monaco takes letters, digits and
 * hyphens in a name, so anything else in the extension (and a hyphen of
 * its own) is written as its character code.
 */
function extensionTheme(scheme: 'light' | 'dark', extension: string): string {
  const spelled = extension.replace(
    /[^a-z0-9]/g,
    (character) => `-${character.charCodeAt(0).toString(16)}`
  );
  return `${MONACO_THEME[scheme]}-x-${spelled}`;
}

function defineThemes(): void {
  const colors = codeThemeColors();
  for (const scheme of ['light', 'dark'] as const) {
    defineTheme(MONACO_THEME[scheme], scheme, colors[scheme]);
    for (const entry of colors.byExtension) {
      defineTheme(extensionTheme(scheme, entry.extension), scheme, entry[scheme]);
    }
  }
}

/**
 * The theme a file is drawn in: its extension's own, when the person's or
 * the organization's rules give it one (code-themes.ts), else the usual
 * theme for the scheme. With no path, the usual theme.
 */
export function monacoThemeFor(dark: boolean, path?: string): string {
  const scheme = dark ? 'dark' : 'light';
  const extension = path === undefined ? null : codeExtensionOf(path);
  const own =
    extension !== null &&
    codeThemeColors().byExtension.some((entry) => entry.extension === extension);
  return own ? extensionTheme(scheme, extension) : MONACO_THEME[scheme];
}

/** The theme the editor on screen was last given, to set again when themes change. */
let themeInUse: string | null = null;

export function noteMonacoTheme(name: string): void {
  themeInUse = name;
}

/** Whether the page is dark right now, as use-dark-theme.ts reads it. */
function pageIsDark(): boolean {
  const theme = document.documentElement.dataset.theme;
  return (
    theme === 'dark' ||
    (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );
}

/**
 * The person's code theme changed while Monaco is loaded: the two themes
 * are defined again, and the one in use is set again, since Monaco keeps
 * drawing a theme as it was when it was last set.
 */
function redefineThemes(): void {
  defineThemes();
  // An editor whose file changes theme with this is given its new name by
  // its own render (use-theme.ts); the name set here covers one that keeps it.
  monacoEditor.editor.setTheme(
    themeInUse ?? (pageIsDark() ? MONACO_THEME.dark : MONACO_THEME.light)
  );
}

let configured = false;

/**
 * The pane's TypeScript and JavaScript (pane-languages.ts): Monaco's own
 * grammars and configuration for the two, under ids the TypeScript worker
 * never attaches to.
 */
function registerPaneLanguages(): void {
  const aliases: [
    string,
    monacoEditor.languages.IMonarchLanguage,
    monacoEditor.languages.LanguageConfiguration,
  ][] = [
    [PANE_LANGUAGE_ALIASES.typescript, typescriptLanguage, typescriptConf],
    [PANE_LANGUAGE_ALIASES.javascript, javascriptLanguage, javascriptConf],
  ];
  for (const [id, language, conf] of aliases) {
    monacoEditor.languages.register({ id });
    monacoEditor.languages.setMonarchTokensProvider(id, language);
    monacoEditor.languages.setLanguageConfiguration(id, conf);
  }
}

export function configureMonacoOnce(): void {
  if (configured || typeof window === 'undefined') return;
  configured = true;

  // Turbopack resolves these `new URL(..., import.meta.url)` worker
  // specifiers at build time; anything else (a string path, a CDN URL)
  // would resolve to nothing in production.
  window.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      if (label === 'typescript' || label === 'javascript') {
        return new Worker(
          new URL('monaco-editor/languages/features/typescript/ts.worker.js', import.meta.url),
          { type: 'module' }
        );
      }
      return new Worker(new URL('monaco-editor/editor/editor.worker.js', import.meta.url), {
        type: 'module',
      });
    },
  };

  defineThemes();
  onCodeThemeColors(redefineThemes);
  registerPaneLanguages();
  loader.config({ monaco: monacoEditor });
}
