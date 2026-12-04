'use client';

/**
 * Code themes: which theme code is drawn in on a light page and on a dark
 * one. A theme is a VS Code colour theme: one of the predefined themes,
 * or a theme file imported here (a `.json` colour theme, as VS Code and
 * the editors that read its themes keep one). Nothing here edits a
 * theme's colours. Under "By file extension", files of some extensions
 * are given a theme of their own (`.sql` in one, the rest in the usual
 * one).
 *
 * One screen for two owners (code-themes-editor.model.ts, which holds
 * what it may do and what Save sends). On Preferences › Code projects,
 * under Appearance, a person picks from the predefined themes, the
 * organization's and the ones they imported. On Settings › General an
 * administrator imports the organization's themes and picks its default
 * for each scheme.
 *
 * Nothing changes outside this card until Save: the samples are drawn
 * here, in the themes picked on screen, by the same highlighter the chat
 * uses. After a save the app shell is rendered again and every code block
 * and the editor follow (components/code-themes-provider.tsx).
 */

import { useMemo, useReducer, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { CODE_SCHEMES, type CodeScheme } from '@renkei/user-prefs/prefs';
import { Badge, Button, Input, Notice, Select, cardClass, insetClass } from '@renkei/ui';
import { PageCodeThemesContext, codeText, useCodeTokens } from '@/components/code-tokens';
import { logFailedResponse } from '@/lib/client-logger';
import { reportFetchFailure } from '@/lib/fetch-json';
import { announcePreferencesChanged } from '@/lib/preferences-events';
import {
  canAddRule,
  canImportTheme,
  canSaveThemes,
  initThemeEditor,
  orgRuleLines,
  pickedOption,
  previewThemes,
  ruleOptions,
  rulePick,
  themeEditorReducer,
  themeOptions,
  themeUse,
  themesProblem,
  themesRequest,
  type ThemeEditorInit,
  type ThemeOptionGroup,
} from './code-themes-editor.model';

const SCHEME_LABEL: Record<CodeScheme, string> = { light: 'Light', dark: 'Dark' };

/** Code that shows most of what a theme colours at least once. */
const SAMPLE = `// Retry an invoice until it is paid
import { sleep } from './util';

const MAX_ATTEMPTS = 3;

export class Billing {
  async retry(invoice: Invoice): Promise<boolean> {
    if (invoice.paid === true) return false;
    const options = { delay: 250, label: "retry", notify: null };
    await sleep(options.delay * this.attempts);
    return this.attempts < MAX_ATTEMPTS;
  }
}`;

/** The sample in one scheme's theme, whatever scheme this page is in (globals.css, `data-code-scheme`). */
function Sample({ scheme }: { scheme: CodeScheme }) {
  const drawn = useCodeTokens(SAMPLE, 'typescript');
  return (
    <pre
      {...drawn.surface}
      aria-label={`Sample on a ${scheme} page`}
      data-code-scheme={scheme}
      className={`${drawn.surface.className ?? ''} overflow-x-auto rounded-md border border-gray-200 p-3 font-mono text-xs leading-5 dark:border-gray-800`}
    >
      {codeText(drawn, SAMPLE)}
    </pre>
  );
}

/** A select's options: the fallback alone, then each group under its heading. */
function ThemeChoices({ groups }: { groups: ThemeOptionGroup[] }) {
  return groups.map((group) => {
    const options = group.options.map((option) => (
      <option key={option.ref ?? ''} value={option.ref ?? ''}>
        {option.label}
      </option>
    ));
    return group.label === null ? (
      options
    ) : (
      <optgroup key={group.label} label={group.label}>
        {options}
      </optgroup>
    );
  });
}

export default function CodeThemesEditor({ init }: { init: ThemeEditorInit }) {
  const [state, dispatch] = useReducer(themeEditorReducer, init, initThemeEditor);
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const person = state.owner === 'person';
  const problem = themesProblem(state);
  // What the samples are drawn in: the picks on screen, saved or not.
  const said = JSON.stringify(previewThemes(state));
  const preview = useMemo(() => previewThemes(state), [said]);

  async function importFile(chosen: File) {
    try {
      const text = await chosen.text();
      dispatch({
        type: 'fileChosen',
        id: crypto.randomUUID().slice(0, 8),
        fileName: chosen.name,
        text,
      });
    } catch {
      dispatch({ type: 'fileUnreadable', fileName: chosen.name });
    }
  }

  async function save() {
    const request = themesRequest(state);
    dispatch({ type: 'saveStarted' });
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
      });
      if (!response.ok) {
        await logFailedResponse('code-themes', 'could not save the code themes', response.clone());
        const answer: unknown = await response.json().catch(() => null);
        const error =
          typeof answer === 'object' &&
          answer !== null &&
          'error' in answer &&
          typeof answer.error === 'string'
            ? answer.error
            : 'Could not save.';
        dispatch({ type: 'saveFailed', error });
        return;
      }
      dispatch({ type: 'saveSucceeded' });
      // The shell draws from the saved themes: this tab's and, for a
      // person's own, every other tab's.
      if (person) announcePreferencesChanged({ documents: ['theme'] });
      else router.refresh();
    } catch (error) {
      reportFetchFailure(request.method, request.url, 0, 'Could not reach the server', error);
      dispatch({ type: 'saveFailed', error: 'Could not reach the server.' });
    }
  }

  return (
    <section aria-labelledby="code-themes-heading" className={cardClass()}>
      <h3 id="code-themes-heading" className="font-semibold">
        Code themes
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        {person
          ? 'The theme code is drawn in, in replies and in the code editor: one for light pages and one for dark. Themes are VS Code colour themes — pick a predefined one or import a theme file.'
          : 'The theme code is drawn in for everyone who has not picked one of their own: one for light pages and one for dark. Themes are VS Code colour themes — pick a predefined one or import a theme file.'}
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {CODE_SCHEMES.map((scheme) => (
          <div key={scheme} className="min-w-0">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">
                {person ? `On ${scheme} pages` : `Default on ${scheme} pages`}
              </span>
              <Select
                uiSize="sm"
                value={pickedOption(state, scheme) ?? ''}
                onChange={(event) =>
                  dispatch({ type: 'picked', scheme, ref: event.target.value || null })
                }
              >
                <ThemeChoices groups={themeOptions(state, scheme)} />
              </Select>
            </label>
            <div className="mt-2">
              <PageCodeThemesContext.Provider value={preview}>
                <Sample scheme={scheme} />
              </PageCodeThemesContext.Provider>
            </div>
          </div>
        ))}
      </div>

      <h4 id="imported-code-themes-heading" className="mt-5 text-sm font-medium">
        {person ? 'Themes you imported' : 'Themes the organization imported'}
      </h4>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        A VS Code colour theme file (.json), from a theme’s extension or from “Developer: Generate
        Color Theme From Current Settings” in VS Code. A theme is offered for light or for dark
        pages, as the file says.
      </p>
      {state.themes.length > 0 ? (
        <ul
          aria-labelledby="imported-code-themes-heading"
          className="mt-1 divide-y divide-gray-200 dark:divide-gray-800"
        >
          {state.themes.map((theme) => {
            const use = themeUse(state, theme);
            return (
              <li key={theme.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{theme.name}</span>
                {use ? <Badge tone="green">{use}</Badge> : null}
                <Badge tone="neutral">{SCHEME_LABEL[theme.scheme]}</Badge>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => dispatch({ type: 'removed', id: theme.id })}
                >
                  Remove<span className="sr-only"> {theme.name}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="mt-2">
        <input
          ref={file}
          type="file"
          accept=".json,.jsonc,application/json"
          aria-label="Theme file"
          className="sr-only"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            // The same file can be chosen again after a refusal.
            event.target.value = '';
            if (chosen) void importFile(chosen);
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={!canImportTheme(state)}
          onClick={() => file.current?.click()}
        >
          Import a theme file
        </Button>
      </div>
      {state.importError ? (
        <Notice tone="warning" className="mt-2" role="alert">
          {state.importError}
        </Notice>
      ) : null}

      <h4 id="code-theme-rules-heading" className="mt-5 text-sm font-medium">
        By file extension
      </h4>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        {person
          ? 'Give files of some extensions a theme of their own, in the editor and in a reply’s code blocks. Your rule for an extension wins over your organization’s.'
          : 'Give files of some extensions a theme of their own for everyone. A person’s own rule for an extension wins over these.'}
      </p>
      {orgRuleLines(state).length > 0 ? (
        <div className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          <p>Your organization sets:</p>
          <ul className="mt-0.5 list-disc pl-5">
            {orgRuleLines(state).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {state.rules.length > 0 ? (
        <ul aria-labelledby="code-theme-rules-heading" className="mt-2 space-y-2">
          {state.rules.map((rule, index) => (
            <li
              key={rule.id}
              className={`${insetClass()} grid items-end gap-2 p-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]`}
            >
              <label className="block text-sm">
                <span className="mb-1 block font-medium">File extensions</span>
                <Input
                  uiSize="sm"
                  value={rule.text}
                  placeholder=".sql, .ddl"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) =>
                    dispatch({ type: 'ruleExtensionsTyped', id: rule.id, text: event.target.value })
                  }
                />
              </label>
              {CODE_SCHEMES.map((scheme) => (
                <label key={scheme} className="block text-sm">
                  <span className="mb-1 block font-medium">On {scheme} pages</span>
                  <Select
                    uiSize="sm"
                    value={rulePick(state, rule, scheme) ?? ''}
                    onChange={(event) =>
                      dispatch({
                        type: 'rulePicked',
                        id: rule.id,
                        scheme,
                        ref: event.target.value || null,
                      })
                    }
                  >
                    <ThemeChoices groups={ruleOptions(state, scheme)} />
                  </Select>
                </label>
              ))}
              <Button
                variant="danger"
                size="sm"
                onClick={() => dispatch({ type: 'ruleRemoved', id: rule.id })}
              >
                Remove<span className="sr-only"> rule {index + 1}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!canAddRule(state)}
          onClick={() => dispatch({ type: 'ruleAdded', id: crypto.randomUUID().slice(0, 8) })}
        >
          Add a rule
        </Button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSaveThemes(state)}>
          {state.status === 'saving' ? 'Saving…' : 'Save themes'}
        </Button>
        {problem ? (
          <span className="text-sm text-amber-700 dark:text-amber-400">{problem}</span>
        ) : null}
        {state.status === 'saved' ? (
          <span role="status" className="text-sm text-green-700 dark:text-green-400">
            Saved.
          </span>
        ) : null}
        {state.status === 'failed' ? (
          <span role="alert" className="text-sm text-red-600 dark:text-red-400">
            {state.error ?? 'Could not save.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}
