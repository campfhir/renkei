'use client';

/**
 * The organization's app themes, on Settings › General: the list a person
 * picks from in Preferences › Appearance, which of them is the default,
 * and an editing panel for one theme — its greys and its accent on a
 * light and a dark page, its fonts, how large and roomy it is, how round
 * its corners. A new theme starts as a copy of one that exists. The theme
 * being edited can be tried on this page before anything is saved
 * (lib/app-theme.ts); it is taken off again when the page is left.
 *
 * What the screen decides is app-themes-editor.model.ts; this file makes
 * the call and draws.
 */

import { useEffect, useReducer, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  APP_SCHEMES,
  DENSITY_SCALE,
  DENSITY_SPACING,
  RADIUS,
  RAMP_STOPS,
  themeColorHex,
  type AppTheme,
  type OrgAppThemes,
} from '@renkei/user-prefs/prefs';
import {
  Badge,
  Button,
  Input,
  Notice,
  Switch,
  buttonClass,
  cardClass,
  insetClass,
} from '@renkei/ui';
import AppThemeSwatch from '@/components/app-theme-swatch';
import { previewAppTheme } from '@/lib/app-theme';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  canCopy,
  canRemove,
  canSave,
  editedTheme,
  firstProblem,
  initThemesEditor,
  refusalWords,
  saveLabel,
  themeProblems,
  themesEditorReducer,
  themesRequest,
  type RampName,
  type SingleColor,
  type ThemesEditorAction,
  type ThemesEditorState,
} from './app-themes-editor.model';

const RAMPS: readonly { ramp: RampName; label: string; hint: string }[] = [
  { ramp: 'neutral', label: 'Greys', hint: 'Surfaces, borders and text.' },
  { ramp: 'accent', label: 'Accent', hint: 'Buttons, links and what is selected.' },
];

const SINGLES: readonly { color: SingleColor; label: string }[] = [
  { color: 'white', label: 'White' },
  { color: 'black', label: 'Black' },
  { color: 'page', label: 'Page' },
  { color: 'text', label: 'Page text' },
];

/** A colour to pick, shown as its swatch; a theme keeps what the picker hands back. */
function ColorField({
  label,
  value,
  onPick,
}: {
  label: string;
  value: string;
  onPick: (color: string) => void;
}) {
  return (
    <input
      type="color"
      aria-label={label}
      title={label}
      value={themeColorHex(value) ?? '#000000'}
      onChange={(event) => onPick(event.target.value)}
      className="h-8 w-full min-w-0 cursor-pointer rounded-sm border border-gray-300 bg-transparent p-0.5 dark:border-gray-700"
    />
  );
}

/** A number on a slider, with what it stands at beside its name. */
function Slider({
  label,
  hint,
  value,
  range,
  step,
  onSet,
}: {
  label: string;
  hint: string;
  value: number;
  range: { min: number; max: number };
  step: number;
  onSet: (value: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-gray-600 tabular-nums dark:text-gray-400">
          {Math.round(value * 100)}%
        </span>
      </span>
      <input
        type="range"
        className="mt-1 w-full"
        min={range.min}
        max={range.max}
        step={step}
        value={value}
        onChange={(event) => onSet(Number(event.target.value))}
      />
      <span className="block text-xs text-gray-600 dark:text-gray-400">{hint}</span>
    </label>
  );
}

function ThemePanel({
  state,
  theme,
  dispatch,
}: {
  state: ThemesEditorState;
  theme: AppTheme;
  dispatch: (action: ThemesEditorAction) => void;
}) {
  const { id } = theme;
  const colors = theme[state.scheme];
  const problems = themeProblems(state, theme);
  return (
    <div className={`mt-3 ${insetClass()}`} data-testid="app-theme-panel">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Name</span>
          <Input
            uiSize="sm"
            value={theme.name}
            onChange={(event) => dispatch({ type: 'renamed', id, name: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Description</span>
          <Input
            uiSize="sm"
            value={theme.description}
            onChange={(event) =>
              dispatch({ type: 'described', id, description: event.target.value })
            }
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Colours on a</span>
        {APP_SCHEMES.map((scheme) => (
          <button
            key={scheme}
            type="button"
            aria-pressed={state.scheme === scheme}
            onClick={() => dispatch({ type: 'schemeShown', scheme })}
            className={buttonClass(state.scheme === scheme ? 'secondary' : 'quiet', 'sm')}
          >
            {scheme} page
          </button>
        ))}
      </div>

      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="min-w-0 space-y-4">
          {RAMPS.map(({ ramp, label, hint }) => (
            <fieldset key={ramp}>
              <legend className="text-sm font-medium">{label}</legend>
              <p className="text-xs text-gray-600 dark:text-gray-400">
                {hint} Lightest (50) to darkest (950).
              </p>
              <div className="mt-1.5 grid grid-cols-11 gap-1">
                {RAMP_STOPS.map((stop, index) => (
                  <ColorField
                    key={stop}
                    label={`${label} ${stop}`}
                    value={colors[ramp][index] ?? ''}
                    onPick={(color) => dispatch({ type: 'rampColorSet', id, ramp, index, color })}
                  />
                ))}
              </div>
              <label className="mt-1.5 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                <span className="w-8 shrink-0">
                  <ColorField
                    label={`Build the ${label.toLowerCase()} from one colour`}
                    value={colors[ramp][5] ?? ''}
                    onPick={(from) => dispatch({ type: 'rampBuilt', id, ramp, from })}
                  />
                </span>
                Build all eleven from one colour
              </label>
            </fieldset>
          ))}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SINGLES.map(({ color, label }) => (
              <label key={color} className="block text-xs text-gray-600 dark:text-gray-400">
                <span className="mb-1 block">{label}</span>
                <ColorField
                  label={label}
                  value={colors[color]}
                  onPick={(value) => dispatch({ type: 'colorSet', id, color, value })}
                />
              </label>
            ))}
          </div>
        </div>
        <AppThemeSwatch
          theme={theme}
          scheme={state.scheme}
          className="self-start rounded-md border border-gray-200 dark:border-gray-700"
        />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {(['sans', 'mono'] as const).map((font) => (
          <label key={font} className="block text-sm">
            <span className="mb-1 block font-medium">
              {font === 'sans' ? 'Font for text' : 'Font for code'}
            </span>
            {/* Typed freely and read as a list on every change: the field
                keeps its own text, so a comma just typed stays where it is. */}
            <Input
              key={`${id}-${font}`}
              uiSize="sm"
              defaultValue={theme.fonts[font].join(', ')}
              onChange={(event) =>
                dispatch({ type: 'fontsTyped', id, font, text: event.target.value })
              }
            />
            <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">
              {font === 'sans'
                ? 'In order of preference, commas between. Geist ships with Renkei; any other is the reader’s own, so end with sans-serif.'
                : 'Geist Mono ships with Renkei; end with monospace.'}
            </span>
          </label>
        ))}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Slider
          label="Size"
          hint="Text and everything around it."
          value={theme.density.scale}
          range={DENSITY_SCALE}
          step={0.0125}
          onSet={(scale) => dispatch({ type: 'scaleSet', id, scale })}
        />
        <Slider
          label="Spacing"
          hint="The room around things, beside the text."
          value={theme.density.spacing}
          range={DENSITY_SPACING}
          step={0.05}
          onSet={(spacing) => dispatch({ type: 'spacingSet', id, spacing })}
        />
        <Slider
          label="Corners"
          hint="0% is square."
          value={theme.radius}
          range={RADIUS}
          step={0.25}
          onSet={(radius) => dispatch({ type: 'radiusSet', id, radius })}
        />
      </div>

      {problems.length > 0 ? (
        <Notice tone="warning" className="mt-3">
          <p className="font-medium">This theme cannot be saved yet.</p>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
    </div>
  );
}

export default function AppThemesEditor({ init }: { init: OrgAppThemes }) {
  const [state, dispatch] = useReducer(themesEditorReducer, init, initThemesEditor);
  const router = useRouter();
  const editing = editedTheme(state);
  const blocked = firstProblem(state);

  // The theme being edited, tried on this page: off until asked for, and
  // taken off again when the panel closes or the page is left.
  const [trying, setTrying] = useState(false);
  const tried = trying ? editing : null;
  useEffect(() => {
    previewAppTheme(tried);
  }, [tried]);
  useEffect(() => () => previewAppTheme(null), []);

  async function save() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch('/api/admin/app-themes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(themesRequest(state)),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        dispatch({ type: 'failed', problem: refusalWords(body) });
        return;
      }
      dispatch({ type: 'stored', value: themesRequest(state) });
      // The shell is drawn again from the saved themes: an operator whose
      // own theme was just edited sees it without a reload.
      router.refresh();
    } catch (error) {
      reportFetchFailure('PUT', '/api/admin/app-themes', 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', problem: 'Could not reach the server.' });
    }
  }

  return (
    <section aria-labelledby="app-themes-heading" className={cardClass()}>
      <h3 id="app-themes-heading" className="font-semibold">
        App themes
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        The looks a person picks from in Preferences › Appearance: colours, fonts, spacing and
        corners. The default is what everyone who has not picked one is shown.
      </p>

      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {state.themes.map((theme) => {
          const isDefault = theme.id === state.default;
          const open = theme.id === state.editing;
          return (
            <li
              key={theme.id}
              className={`overflow-hidden rounded-lg border bg-white dark:bg-gray-900 ${
                open
                  ? 'border-blue-600 ring-1 ring-blue-600 dark:border-blue-400 dark:ring-blue-400'
                  : 'border-gray-200 dark:border-gray-700'
              }`}
            >
              <div className="grid grid-cols-2">
                <AppThemeSwatch theme={theme} scheme="light" />
                <AppThemeSwatch theme={theme} scheme="dark" />
              </div>
              <div className="border-t border-gray-200 px-3 py-2 dark:border-gray-700">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span className="truncate">{theme.name || 'Unnamed theme'}</span>
                  {isDefault ? <Badge tone="blue">Default</Badge> : null}
                </p>
                <div className="mt-2 flex gap-1 whitespace-nowrap">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => dispatch({ type: 'opened', id: open ? null : theme.id })}
                    className={buttonClass('secondary', 'sm')}
                  >
                    {open ? 'Close' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    disabled={!canCopy(state)}
                    onClick={() => dispatch({ type: 'copied', id: theme.id })}
                    className={buttonClass('quiet', 'sm')}
                  >
                    Copy
                  </button>
                  {isDefault ? null : (
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'defaultSet', id: theme.id })}
                      className={buttonClass('quiet', 'sm')}
                    >
                      Set default
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canRemove(state)}
                    aria-label={`Delete ${theme.name}`}
                    onClick={() => dispatch({ type: 'removed', id: theme.id })}
                    className={buttonClass('quiet', 'sm')}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {editing ? (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Editing {editing.name || 'a theme'}</h4>
            <label className="flex items-center gap-2 text-sm">
              <Switch label="Try it on this page" checked={trying} onChange={setTrying} />
              Try it on this page
            </label>
          </div>
          <ThemePanel state={state} theme={editing} dispatch={dispatch} />
        </>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => void save()} disabled={!canSave(state)}>
          {saveLabel(state)}
        </Button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.problem ? (
          <span role="alert" className="text-sm text-red-600 dark:text-red-400">
            {state.problem}
          </span>
        ) : null}
        {blocked && !state.problem ? (
          <span className="text-sm text-amber-700 dark:text-amber-400">
            {blocked.theme.name ? `${blocked.theme.name}: ` : ''}
            {blocked.why}
          </span>
        ) : null}
      </div>
    </section>
  );
}
