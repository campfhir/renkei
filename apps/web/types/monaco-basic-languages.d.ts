/**
 * vendor: Monaco ships its language definitions as plain ESM without
 * declarations. The paths are the exports-map form monaco-editor 0.56
 * introduced (`languages/definitions`).
 *
 * why: the code pane reuses the configuration of two of them under ids of its
 * own (lib/monaco/setup.ts), so it needs their shape.
 */

declare module 'monaco-editor/languages/definitions/typescript/typescript.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
  export const language: languages.IMonarchLanguage;
}

declare module 'monaco-editor/languages/definitions/javascript/javascript.js' {
  import type { languages } from 'monaco-editor';
  export const conf: languages.LanguageConfiguration;
  export const language: languages.IMonarchLanguage;
}
