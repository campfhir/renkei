'use client';

/**
 * Organization › Sign-in's "Sign-in page" card: the words on the
 * organization's button, its logos, and the sign-in card itself drawn
 * from them. The rules are branding.model.ts's.
 */

import { useReducer, useRef } from 'react';
import { isString, recordOrNull } from '@renkei/guards';
import { Button, Input, Notice, cardClass, insetClass, labelClass } from '@renkei/ui';
import SignInCard from '@/components/sign-in-card';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  BUTTON_TEXT_MAX,
  LOGO_ACCEPT,
  LOGO_THEMES,
  parseBranding,
  type LogoTheme,
  type SignInBranding,
} from '@/lib/sign-in/branding-rules';
import type { ExternalProvider } from '@/lib/sign-in/providers';
import {
  canRemoveLogo,
  canSave,
  init,
  logoRoute,
  pickProblem,
  preview,
  problem,
  reducer,
  saveBody,
} from './branding.model';

const LOGO_LABEL: Record<LogoTheme, string> = { light: 'Light logo', dark: 'Dark logo' };
/** The page each logo sits on, whatever theme the administrator is in. */
const SWATCH: Record<LogoTheme, string> = { light: 'bg-white!', dark: 'bg-black!' };

export default function SignInBrandingCard({
  initial,
  providers,
  password,
}: {
  initial: SignInBranding;
  /** The other providers switched on, so the preview shows their buttons too. */
  providers: readonly ExternalProvider[];
  /** The password form as the sign-in page draws it, where passwords are on. */
  password: React.ReactNode;
}) {
  const [state, dispatch] = useReducer(reducer, initial, init);
  const pickers = { light: useRef<HTMLInputElement>(null), dark: useRef<HTMLInputElement>(null) };

  async function save() {
    dispatch({ type: 'sent', what: 'text' });
    const sent = await sendJsonFull<SignInBranding>(
      '/api/admin/sign-in-branding',
      'PUT',
      saveBody(state)
    );
    if (sent.error || !sent.data) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not save' });
      return;
    }
    dispatch({ type: 'saved', what: 'text', branding: sent.data });
  }

  async function answered(theme: LogoTheme, response: Response, fallback: string) {
    const body: unknown = await response.json().catch(() => null);
    const branding = response.ok ? parseBranding(body) : null;
    if (!branding) {
      const said = recordOrNull(body)?.error;
      dispatch({ type: 'refused', error: isString(said) ? said : fallback });
      return;
    }
    dispatch({ type: 'saved', what: theme, branding });
  }

  async function upload(theme: LogoTheme, file: File) {
    const refusal = pickProblem(file);
    if (refusal) {
      dispatch({ type: 'refused', error: refusal });
      return;
    }
    dispatch({ type: 'sent', what: theme });
    try {
      const response = await fetch(logoRoute(theme), { method: 'PUT', body: file });
      await answered(theme, response, 'Could not upload');
    } catch {
      dispatch({ type: 'refused', error: 'Could not reach the server.' });
    }
  }

  async function remove(theme: LogoTheme) {
    dispatch({ type: 'sent', what: theme });
    try {
      await answered(
        theme,
        await fetch(logoRoute(theme), { method: 'DELETE' }),
        'Could not remove'
      );
    } catch {
      dispatch({ type: 'refused', error: 'Could not reach the server.' });
    }
  }

  const shown = preview(state);
  const refusal = problem(state) ?? state.error;

  return (
    <section className={`${cardClass()} mt-4 text-sm`} aria-labelledby="sign-in-page">
      <h2
        id="sign-in-page"
        className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500"
      >
        Sign-in page
      </h2>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave(state)) void save();
            }}
          >
            <div className="min-w-0 flex-1">
              <label className={labelClass} htmlFor="sign-in-button-text">
                Button text
              </label>
              <Input
                id="sign-in-button-text"
                value={state.text}
                maxLength={BUTTON_TEXT_MAX + 20}
                placeholder="Your organization"
                onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
              />
            </div>
            <Button type="submit" variant="primary" disabled={!canSave(state)}>
              Save
            </Button>
          </form>

          {LOGO_THEMES.map((theme) => (
            <div key={theme} data-testid={`sign-in-logo-${theme}`}>
              <span className={labelClass}>{LOGO_LABEL[theme]}</span>
              <div className="flex items-center gap-2">
                <div
                  className={`${insetClass()} ${SWATCH[theme]} flex h-16 min-w-0 flex-1 items-center justify-center p-2`}
                >
                  <LogoOn theme={theme} logos={shown.logos} />
                </div>
                <input
                  ref={pickers[theme]}
                  type="file"
                  accept={LOGO_ACCEPT}
                  className="sr-only"
                  aria-label={LOGO_LABEL[theme]}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void upload(theme, file);
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={state.busy !== null}
                  onClick={() => pickers[theme].current?.click()}
                >
                  Upload
                </Button>
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  disabled={!canRemoveLogo(state, theme)}
                  onClick={() => void remove(theme)}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}

          {refusal && <Notice tone="error">{refusal}</Notice>}
        </div>

        <div
          inert
          aria-label="Preview"
          role="group"
          className={`${insetClass()} flex justify-center bg-gray-50 p-4 dark:bg-black`}
        >
          <SignInCard
            branding={shown}
            organizationHref="#"
            providers={providers.map((provider) => ({ provider, href: '#' }))}
          >
            {password}
          </SignInCard>
        </div>
      </div>
    </section>
  );
}

/** One theme's logo on that theme's page: its own, or the other's where it has none. */
function LogoOn({ theme, logos }: { theme: LogoTheme; logos: SignInBranding['logos'] }) {
  const src = logos[theme] ?? logos[theme === 'light' ? 'dark' : 'light'];
  if (!src) return <span className="text-xs text-gray-500">None</span>;
  // Plain <img>: a small picture served by the app's own route.
  return <img src={src} alt="" className="h-full w-full object-contain" />;
}
