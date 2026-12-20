/**
 * Draws a look (a colour theme, a font and a spacing): the <style> that
 * gives Tailwind's greys, its blue, its spacing, its corners and the fonts
 * the look's values (@renkei/user-prefs' `appLookCss`; app/globals.css
 * lists the variables). Rendered on the server, in the document as it
 * arrives, so a page is never painted in one look and then another. The
 * app layout renders it with the person's picks; a page outside the app
 * (setup, the consent screen) with the organization's defaults.
 *
 * Nothing is rendered when the organization has none of the three, and
 * the app is drawn as its stylesheet draws it. The CSS is built from values that
 * were each checked as a colour, a font name or a number when the theme
 * was read, never from text a person typed into a rule.
 */

import { appLookCss, type AppLook } from '@renkei/user-prefs/prefs';
import { APP_THEME_STYLE_ID } from '@/lib/app-theme';

export default function AppThemeStyle({ look }: { look: AppLook }) {
  const css = appLookCss(look);
  if (!css) return null;
  return (
    <style
      id={APP_THEME_STYLE_ID}
      data-app-theme={look.theme?.id}
      data-app-font={look.font?.id}
      data-app-density={look.density?.id}
      dangerouslySetInnerHTML={{ __html: css }}
    />
  );
}
