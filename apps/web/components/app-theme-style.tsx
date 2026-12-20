/**
 * Draws an app theme: the <style> that gives Tailwind's greys, its blue,
 * its spacing, its corners and the fonts the theme's values
 * (@renkei/user-prefs' `appThemeCss`; app/globals.css lists the
 * variables). Rendered on the server, in the document as it arrives, so a
 * page is never painted in one theme and then another. The app layout
 * renders it with the person's theme; a page outside the app (setup, the
 * consent screen) with the organization's default.
 *
 * Nothing is rendered when there are no themes at all, and the app is
 * drawn as its stylesheet draws it. The CSS is built from values that
 * were each checked as a colour, a font name or a number when the theme
 * was read, never from text a person typed into a rule.
 */

import { appThemeCss, type AppTheme } from '@renkei/user-prefs/prefs';
import { APP_THEME_STYLE_ID } from '@/lib/app-theme';

export default function AppThemeStyle({ theme }: { theme: AppTheme | null }) {
  if (!theme) return null;
  return (
    <style
      id={APP_THEME_STYLE_ID}
      data-app-theme={theme.id}
      dangerouslySetInnerHTML={{ __html: appThemeCss(theme) }}
    />
  );
}
