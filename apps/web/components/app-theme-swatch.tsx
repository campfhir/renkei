/**
 * A small picture of an app theme on a light or a dark page: a card on the
 * page, a line of text and a quieter one in the theme's font, a button and
 * a link in its accent, with its corners. Drawn from the theme's own
 * values, not from the page's, so a list of themes shows each as it would
 * look whichever one the page itself is in. Decoration: the theme's name
 * beside it is what a screen reader hears.
 */

import { fontFamilyCss, type AppScheme, type AppTheme } from '@renkei/user-prefs/prefs';

export default function AppThemeSwatch({
  theme,
  scheme,
  className = '',
}: {
  theme: AppTheme;
  scheme: AppScheme;
  className?: string;
}) {
  const colors = theme[scheme];
  const light = scheme === 'light';
  // The stops a page really uses: grey 50 behind a white card on a light
  // page, black behind a grey 900 card on a dark one.
  const grey = (index: number): string => colors.neutral[index] ?? '';
  const corner = `${0.375 * theme.radius}rem`;
  return (
    <div
      aria-hidden
      className={`p-2 ${className}`}
      style={{
        background: light ? grey(0) : colors.black,
        fontFamily: fontFamilyCss(theme.fonts.sans),
      }}
    >
      <div
        className="border p-2"
        style={{
          background: light ? colors.white : grey(9),
          borderColor: light ? grey(2) : grey(8),
          borderRadius: corner,
          color: light ? grey(9) : grey(1),
        }}
      >
        <div className="text-sm leading-none font-semibold">Aa</div>
        <div
          className="mt-1 text-[0.65rem] leading-tight"
          style={{ color: light ? grey(6) : grey(4) }}
        >
          Quiet text
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <span
            className="px-1.5 py-0.5 text-[0.6rem] leading-tight font-medium"
            style={{
              background: colors.accent[6],
              color: colors.white,
              borderRadius: corner,
            }}
          >
            Button
          </span>
          <span
            className="text-[0.6rem] leading-tight"
            style={{ color: light ? colors.accent[6] : colors.accent[4] }}
          >
            Link
          </span>
        </div>
      </div>
    </div>
  );
}
