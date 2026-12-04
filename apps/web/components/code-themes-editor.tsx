'use client';

/**
 * Code themes: which theme code is drawn in on a light page and on a dark
 * one, and the themes themselves — a name and a colour for each thing a
 * theme colours (comments, keywords, strings, numbers, booleans, …).
 * Under "By file extension", files of some extensions are given a theme
 * of their own (`.sql` in one, the rest in the usual one).
 *
 * One screen for two owners (code-themes-editor.model.ts, which holds
 * what it may do and what Save sends). On Preferences › Code projects,
 * under Appearance, a person picks from the organization's themes and
 * their own, and makes and edits their own. On Settings › General an
 * administrator edits the organization's list and picks its default for
 * each scheme.
 *
 * Nothing changes outside this card until Save: the sample beside a
 * theme's colours is drawn here, in those colours, by the same highlighter
 * the chat uses. After a save the app shell is rendered again and every
 * code block and the editor follow (components/code-theme-style.tsx).
 */

import { useReducer, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import {
  CODE_COLOR_ROLES,
  CODE_SCHEMES,
  codeThemeVars,
  type CodeScheme,
  type CodeTheme,
} from '@renkei/user-prefs/prefs';
import { Button, Input, Notice, Select, cardClass, insetClass } from '@renkei/ui';
import { highlightedTokens } from '@/components/code-tokens';
import { logFailedResponse } from '@/lib/client-logger';
import { reportFetchFailure } from '@/lib/fetch-json';
import { announcePreferencesChanged } from '@/lib/preferences-events';
import {
  CODE_BACKGROUND,
  canAddRule,
  canAddTheme,
  canSaveThemes,
  faintRoles,
  initThemeEditor,
  orgRuleLines,
  pickedOption,
  ruleOptions,
  rulePick,
  themeEditorReducer,
  themeFor,
  themeOptions,
  themesProblem,
  themesRequest,
  type ThemeEditorInit,
} from './code-themes-editor.model';

const SCHEME_LABEL: Record<CodeScheme, string> = { light: 'Light', dark: 'Dark' };

/** Code that shows every role a theme colours at least once. */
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

const SAMPLE_DIFF = `-const MAX_ATTEMPTS = 5;
+const MAX_ATTEMPTS = 3;`;

/** A theme's colours on the page its scheme's code sits on, whatever theme this page is in. */
function Sample({ theme }: { theme: CodeTheme }) {
  // CSS variables are not in CSSProperties' keys; these are the `--hl-*` the tokens read.
  const style: CSSProperties = {
    ...codeThemeVars(theme.colors),
    background: CODE_BACKGROUND[theme.scheme],
    color: theme.scheme === 'dark' ? '#ededed' : '#171717',
  };
  return (
    <pre
      aria-label={`Sample in ${theme.name.trim() || 'this theme'}`}
      data-code-theme-sample={theme.scheme}
      style={style}
      className="code-tokens overflow-x-auto rounded-md p-3 font-mono text-xs leading-5"
    >
      {highlightedTokens(SAMPLE, 'typescript')}
      {'\n\n'}
      {highlightedTokens(SAMPLE_DIFF, 'diff')}
    </pre>
  );
}

export default function CodeThemesEditor({ init }: { init: ThemeEditorInit }) {
  const [state, dispatch] = useReducer(themeEditorReducer, init, initThemeEditor);
  const router = useRouter();
  const person = state.owner === 'person';
  const problem = themesProblem(state);
  const editing = state.themes.find((theme) => theme.id === state.editing) ?? null;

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
          ? 'The colours code is drawn in, in replies and in the code editor. Pick one theme for light pages and one for dark, from your organization’s or your own.'
          : 'The colours code is drawn in for everyone who has not picked a theme of their own. Each theme is made for light or for dark pages; one of each is the default.'}
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {CODE_SCHEMES.map((scheme) => (
          <label key={scheme} className="block text-sm">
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
              {themeOptions(state, scheme).map((option) => (
                <option key={option.ref ?? ''} value={option.ref ?? ''}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
        ))}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {CODE_SCHEMES.map((scheme) => (
          <Sample key={scheme} theme={themeFor(state, scheme)} />
        ))}
      </div>

      <h4 className="mt-4 text-sm font-medium">
        {person ? 'Your themes' : 'The organization’s themes'}
      </h4>
      {state.themes.length === 0 ? (
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {person
            ? 'None yet. A new theme starts from the colours you see above.'
            : 'None. Code is drawn in the built-in themes until one is added.'}
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-800">
          {state.themes.map((theme) => (
            <li key={theme.id} className="flex flex-wrap items-center gap-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {theme.name.trim() || 'Untitled'}
                <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                  {SCHEME_LABEL[theme.scheme]}
                </span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                aria-expanded={state.editing === theme.id}
                onClick={() =>
                  dispatch(
                    state.editing === theme.id
                      ? { type: 'closed' }
                      : { type: 'opened', id: theme.id }
                  )
                }
              >
                {state.editing === theme.id ? 'Done' : 'Edit'}
                <span className="sr-only"> {theme.name}</span>
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => dispatch({ type: 'removed', id: theme.id })}
              >
                Delete<span className="sr-only"> {theme.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <ThemeColors
          theme={editing}
          onRename={(name) => dispatch({ type: 'renamed', id: editing.id, name })}
          onColor={(role, color) => dispatch({ type: 'recolored', id: editing.id, role, color })}
        />
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {CODE_SCHEMES.map((scheme) => (
          <Button
            key={scheme}
            variant="secondary"
            size="sm"
            disabled={!canAddTheme(state)}
            onClick={() => dispatch({ type: 'added', id: crypto.randomUUID().slice(0, 8), scheme })}
          >
            New {scheme} theme
          </Button>
        ))}
      </div>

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
                    {ruleOptions(state, scheme).map((option) => (
                      <option key={option.ref ?? ''} value={option.ref ?? ''}>
                        {option.label}
                      </option>
                    ))}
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

/** One theme open: its name, a colour for each role, and the sample in those colours. */
function ThemeColors({
  theme,
  onRename,
  onColor,
}: {
  theme: CodeTheme;
  onRename: (name: string) => void;
  onColor: (role: (typeof CODE_COLOR_ROLES)[number]['id'], color: string) => void;
}) {
  const faint = faintRoles(theme);
  return (
    <div className={`${insetClass()} mt-2 p-3`} data-code-theme-editing={theme.id}>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Name</span>
        <Input
          uiSize="sm"
          value={theme.name}
          onChange={(event) => onRename(event.target.value)}
          className="max-w-xs"
        />
      </label>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <ul className="grid content-start gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {CODE_COLOR_ROLES.map((role) => (
            <li key={role.id}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="color"
                  value={theme.colors[role.id]}
                  onChange={(event) => onColor(role.id, event.target.value)}
                  className="h-7 w-9 shrink-0 cursor-pointer rounded border border-gray-300 bg-transparent p-0.5 dark:border-gray-700"
                />
                <span className="min-w-0">
                  <span className="block">{role.label}</span>
                  <span
                    aria-hidden
                    className="block truncate font-mono text-xs text-gray-500 dark:text-gray-400"
                  >
                    {role.example}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <Sample theme={theme} />
      </div>
      {faint.length > 0 ? (
        <Notice tone="warning" className="mt-3">
          Hard to read on a {theme.scheme} page:{' '}
          {CODE_COLOR_ROLES.filter((role) => faint.includes(role.id))
            .map((role) => role.label.toLowerCase())
            .join(', ')}
          .
        </Notice>
      ) : null}
    </div>
  );
}
