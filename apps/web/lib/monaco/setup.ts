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
 * Colouring is not Monaco's own: the tokenizers are the TextMate
 * grammars and the themes the VS Code themes of the app's one
 * highlighter (textmate.ts), so a file in the pane and the same code
 * quoted in a reply read alike. An editor asks for its theme with
 * `useMonacoTheme` (use-theme.ts): the person's for the page's scheme,
 * or the one their rules give the file's extension.
 */

import { loader } from '@monaco-editor/react';
import * as monacoEditor from 'monaco-editor';
import { PANE_LANGUAGE_ALIASES } from './pane-languages';
import { registerTextmateLanguages } from './textmate';
// monaco-editor 0.56 reorganized its ESM entry points behind an exports
// map: `monaco-editor/<path>` resolves to `esm/vs/<path>`, and the deep
// `monaco-editor/esm/vs/…` form no longer does. Language definitions live
// under languages/definitions, the language workers under
// languages/features.
import { conf as typescriptConf } from 'monaco-editor/languages/definitions/typescript/typescript.js';
import { conf as javascriptConf } from 'monaco-editor/languages/definitions/javascript/javascript.js';

let configured = false;

/**
 * The pane's TypeScript and JavaScript (pane-languages.ts): Monaco's own
 * configuration for the two (brackets, comments, indentation), under ids
 * the TypeScript worker never attaches to. Their colouring is the
 * highlighter's, like every other language's.
 */
function registerPaneLanguages(): void {
  const aliases: [string, monacoEditor.languages.LanguageConfiguration][] = [
    [PANE_LANGUAGE_ALIASES.typescript, typescriptConf],
    [PANE_LANGUAGE_ALIASES.javascript, javascriptConf],
  ];
  for (const [id, conf] of aliases) {
    monacoEditor.languages.register({ id });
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

  registerPaneLanguages();
  registerTextmateLanguages(monacoEditor, PANE_LANGUAGE_ALIASES);
  loader.config({ monaco: monacoEditor });
}
