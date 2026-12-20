/**
 * The browser side of app themes: showing a look before it is saved.
 *
 * The look a person has saved (a colour theme, a font and a spacing) is
 * drawn by the server, as a <style> the layout renders
 * (components/app-theme-style.tsx). A pick in the Appearance form, or an
 * entry an administrator is still editing, is shown at once by a second
 * <style> placed after it, which wins by coming later. Clearing the
 * preview leaves the saved look as it was.
 *
 * And handing the theme on to what is drawn in a frame of its own: a
 * preview card has its own small stylesheet and its own variables
 * (lib/mcp-widgets/src/ui.ts), which `cardThemeVariables` fills from the
 * page's.
 */

import { appLookCss, type AppLook } from '@renkei/user-prefs/prefs';

/** The <style> the server draws the saved look with. */
export const APP_THEME_STYLE_ID = 'app-theme';
/** The <style> a look being tried is drawn with, after the saved one. */
export const APP_THEME_PREVIEW_ID = 'app-theme-preview';

/**
 * Draw `look` over the saved one, or with null go back to the saved one.
 * A part of the look that is null is left as the saved look draws it, so
 * trying a font moves no colour.
 */
export function previewAppTheme(look: AppLook | null): void {
  const existing = document.getElementById(APP_THEME_PREVIEW_ID);
  const css = look ? appLookCss(look) : '';
  if (!css) {
    existing?.remove();
    return;
  }
  const style = existing ?? document.createElement('style');
  style.id = APP_THEME_PREVIEW_ID;
  style.textContent = css;
  // Appended even when it exists: the last <style> in the document wins,
  // and the saved look's is rendered again whenever the layout is.
  document.body.appendChild(style);
}

/** A preview card's variables, each from the page's variable for a light page and for a dark one. */
const CARD_VARIABLES: readonly (readonly [string, string, string])[] = [
  ['--card-bg', '--color-white', '--color-gray-900'],
  ['--card-fg', '--color-gray-900', '--color-gray-100'],
  ['--card-muted', '--color-gray-500', '--color-gray-400'],
  ['--card-border', '--color-gray-200', '--color-gray-700'],
  ['--card-field-bg', '--color-gray-50', '--color-gray-800'],
  ['--card-accent', '--color-blue-600', '--color-blue-400'],
  ['--card-accent-fg', '--color-white', '--color-gray-950'],
  ['--card-font', '--app-font', '--app-font'],
  ['--card-radius', '--radius-md', '--radius-md'],
];

/**
 * The page's theme as a preview card's variables, read off the page as it
 * is drawn now: a card in a frame shares none of the page's styles, so the
 * chat hands them over at the card's handshake (widget-card.model.ts). A
 * font the app ships is not loaded in the frame; the theme's next font is
 * what the card is set in.
 */
export function cardThemeVariables(scheme: 'light' | 'dark'): Record<string, string> {
  const page = getComputedStyle(document.documentElement);
  const variables: Record<string, string> = {};
  for (const [card, light, dark] of CARD_VARIABLES) {
    const value = page.getPropertyValue(scheme === 'light' ? light : dark).trim();
    if (value) variables[card] = value;
  }
  return variables;
}
