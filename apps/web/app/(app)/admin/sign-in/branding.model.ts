/**
 * Organization › Sign-in's "Sign-in page" card (branding.tsx): the words
 * on the organization's button, a logo for a light page and one for a
 * dark page, and the sign-in card drawn from what is typed. The words
 * are saved with Save; a logo is kept the moment it is picked.
 */

import {
  BUTTON_TEXT_MAX,
  logoFileProblem,
  type LogoTheme,
  type SignInBranding,
} from '@/lib/sign-in/branding-rules';

export interface State {
  saved: SignInBranding;
  /** The button's words as typed. */
  text: string;
  /** What is on its way: the words, or one logo. */
  busy: 'text' | LogoTheme | null;
  error: string | null;
}

export type Action =
  | { type: 'typed'; text: string }
  | { type: 'sent'; what: 'text' | LogoTheme }
  | { type: 'saved'; branding: SignInBranding; what: 'text' | LogoTheme }
  | { type: 'refused'; error: string };

export const init = (saved: SignInBranding): State => ({
  saved,
  text: saved.buttonText,
  busy: null,
  error: null,
});

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'typed':
      return { ...state, text: action.text, error: null };
    case 'sent':
      return { ...state, busy: action.what, error: null };
    case 'saved':
      // A logo kept while words are being typed leaves the typing alone.
      return {
        saved: action.branding,
        text: action.what === 'text' ? action.branding.buttonText : state.text,
        busy: null,
        error: null,
      };
    case 'refused':
      return { ...state, busy: null, error: action.error };
  }
}

export const changed = (state: State): boolean => state.text.trim() !== state.saved.buttonText;

export const problem = (state: State): string | null =>
  state.text.trim().length > BUTTON_TEXT_MAX ? 'That is too long.' : null;

export const canSave = (state: State): boolean =>
  state.busy === null && changed(state) && problem(state) === null;

export const saveBody = (state: State): { buttonText: string } => ({
  buttonText: state.text.trim(),
});

/** What the preview is drawn from: the saved logos and the words as typed. */
export const preview = (state: State): SignInBranding => ({
  buttonText: state.text,
  logos: state.saved.logos,
});

/** Why a picked file is not sent; null when it is. */
export const pickProblem = logoFileProblem;

export const logoRoute = (theme: LogoTheme): string => `/api/admin/sign-in-branding/logo/${theme}`;

/** A theme's own logo can be removed; one borrowed from the other theme cannot. */
export const canRemoveLogo = (state: State, theme: LogoTheme): boolean =>
  state.busy === null && state.saved.logos[theme] !== null;
