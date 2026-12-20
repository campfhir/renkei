'use client';

/**
 * Auto/Light/Dark and the app theme, each applied the instant it is
 * picked — not just on save — so choosing one is its own preview. The
 * mode goes into this browser's cache (see lib/theme.ts), which is how
 * the shell's ThemeSync — this tab's and every other open tab's — learns
 * to render it and, for Auto, to start following the system again. A
 * theme is drawn over the saved one (lib/app-theme.ts) until the form is
 * left. Saving is what makes either survive: on the next full load the
 * saved preference wins and overwrites an unsaved pick, and only the saved
 * one follows to another browser.
 *
 * What the form decides is theme-form.model.ts; this file makes the call
 * and draws.
 */

import { useEffect, useReducer } from 'react';
import type { AppTheme, OrgAppThemes, ThemeMode, ThemePrefs } from '@renkei/user-prefs/prefs';
import { applyThemeMode, setStoredThemeMode } from '@/lib/theme';
import { previewAppTheme } from '@/lib/app-theme';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import AppThemeSwatch from '@/components/app-theme-swatch';
import { reportFetchFailure } from '@/lib/fetch-json';
import { logFailedResponse } from '@/lib/client-logger';
import { announcePreferencesChanged } from '@/lib/preferences-events';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import {
  canSave,
  defaultTheme,
  initThemeForm,
  saveLabel,
  themeFormReducer,
  themeRequest,
  themeToPreview,
  themeTraits,
} from './theme-form.model';

const THEME_MODES: readonly { value: ThemeMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Matches your system, and follows it if it changes.' },
  { value: 'light', label: 'Light', hint: '' },
  { value: 'dark', label: 'Dark', hint: '' },
];

/** One theme to pick: its picture on a light and a dark page, its name and what it is like. */
function ThemeOption({
  theme,
  name,
  note,
  checked,
  isDefault,
  onPick,
}: {
  theme: AppTheme;
  name: string;
  note: string;
  checked: boolean;
  isDefault: boolean;
  onPick: () => void;
}) {
  return (
    <label
      className={`block cursor-pointer overflow-hidden rounded-lg border bg-white has-focus-visible:ring-2 has-focus-visible:ring-blue-500 dark:bg-gray-900 ${
        checked
          ? 'border-blue-600 ring-1 ring-blue-600 dark:border-blue-400 dark:ring-blue-400'
          : 'border-gray-200 hover:border-gray-400 dark:border-gray-700 dark:hover:border-gray-500'
      }`}
    >
      <input
        type="radio"
        name="app-theme"
        className="sr-only"
        checked={checked}
        onChange={onPick}
      />
      <span className="grid grid-cols-2">
        <AppThemeSwatch theme={theme} scheme="light" />
        <AppThemeSwatch theme={theme} scheme="dark" />
      </span>
      <span className="block border-t border-gray-200 px-3 py-2 dark:border-gray-700">
        <span className="flex items-center gap-2 text-sm font-medium">
          {name}
          {isDefault ? <Badge tone="neutral">Default</Badge> : null}
        </span>
        <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">{note}</span>
      </span>
    </label>
  );
}

export default function ThemeForm({ initial, org }: { initial: ThemePrefs; org: OrgAppThemes }) {
  const [state, dispatch] = useReducer(themeFormReducer, { prefs: initial, org }, initThemeForm);
  const { prefs, status } = state;

  // A pick is drawn over the page's own theme until the server has drawn
  // the page in it (a save, then the shell rendered again, which is what
  // moves `initial`), and taken off when the form is left: what the next
  // page shows is what is saved.
  useEffect(() => {
    dispatch({ type: 'drawn', pick: initial.appTheme });
  }, [initial.appTheme]);
  const preview = themeToPreview(state);
  useEffect(() => {
    previewAppTheme(preview);
  }, [preview]);
  useEffect(() => () => previewAppTheme(null), []);

  function chooseMode(mode: ThemeMode) {
    dispatch({ type: 'modePicked', mode });
    setStoredThemeMode(mode);
    applyThemeMode(mode);
  }

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Only what changed: the mode is also set from the shell's own menu.
        body: JSON.stringify(themeRequest(state)),
      });
      if (response.ok) {
        dispatch({ type: 'stored' });
        // The shell, and every other tab, renders from the saved theme:
        // the colours and the line-number gutter follow now rather than
        // on the next load.
        announcePreferencesChanged({ documents: ['theme'] });
      } else {
        await logFailedResponse('preferences', 'could not save the theme', response);
        dispatch({ type: 'failed' });
      }
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'failed' });
    }
  }

  const anchor = useCoachAnchor('prefs-appearance');
  const orgDefault = defaultTheme(state);
  return (
    <section aria-labelledby="appearance-heading" {...anchor} className={cardClass()}>
      <h3 id="appearance-heading" className="font-semibold">
        Appearance
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        How Renkei looks on this and every other device you sign into.
      </p>

      <fieldset className="mt-3">
        <legend className="sr-only">Light or dark</legend>
        <div className="flex flex-wrap gap-4">
          {THEME_MODES.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="theme-mode"
                className="shrink-0"
                checked={prefs.mode === option.value}
                onChange={() => chooseMode(option.value)}
              />
              {option.label}
              {option.hint ? (
                <span className="text-xs text-gray-500 dark:text-gray-400">{option.hint}</span>
              ) : null}
            </label>
          ))}
        </div>
      </fieldset>

      {orgDefault ? (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Theme</legend>
          <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">
            Colours, font and spacing. Each is shown on a light page and on a dark one.
          </p>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ThemeOption
              theme={orgDefault}
              name="Organization default"
              note={`${orgDefault.name}, and whatever your organization changes it to.`}
              checked={prefs.appTheme === null}
              isDefault={false}
              onPick={() => dispatch({ type: 'themePicked', id: null })}
            />
            {org.themes.map((theme) => (
              <ThemeOption
                key={theme.id}
                theme={theme}
                name={theme.name}
                note={theme.description || themeTraits(theme)}
                checked={prefs.appTheme === theme.id}
                isDefault={theme.id === orgDefault.id}
                onPick={() => dispatch({ type: 'themePicked', id: theme.id })}
              />
            ))}
          </div>
        </fieldset>
      ) : null}

      <label className="mt-4 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={prefs.codeLineNumbers}
          onChange={(event) => dispatch({ type: 'lineNumbersSet', on: event.target.checked })}
        />
        <span>
          <span className="block">Show line numbers in code blocks</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            A gutter down the left of every fenced code block. It never rides along when you copy
            the code.
          </span>
        </span>
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave(state)}
          className={buttonClass()}
        >
          {saveLabel(state)}
        </button>
        {status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">Could not save.</span>
        ) : null}
      </div>
    </section>
  );
}
