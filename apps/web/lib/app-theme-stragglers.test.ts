/**
 * App themes reach every surface, held statically across the web app and
 * the shared components.
 *
 * A theme is drawn by giving other values to the variables Tailwind
 * compiles `gray-*`, `blue-*`, `white`, `black`, the spacing unit, the
 * corner sizes and the fonts to (app/globals.css lists them;
 * @renkei/user-prefs' app-themes.ts writes them). A surface styled any
 * other way is a straggler: it stays as it is under every theme. So, in a
 * component or in the stylesheet:
 *
 *   - a grey is `gray-*`: not slate, zinc, neutral or stone, which no
 *     theme moves;
 *   - a colour is a class or a variable, not a literal hex: a literal is
 *     the same under every theme and in both schemes;
 *   - a corner is `rounded-sm` and up, which read the theme's corner
 *     sizes: bare `rounded` compiles to a fixed quarter rem.
 *
 * Red, amber and green say a state, and purple, indigo, orange and teal
 * tell kinds apart (@renkei/ui's badges): those are meant to stay. A file
 * whose colours are someone else's, or data, goes in LITERAL_COLOURS with
 * the reason, not around this test.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const WEB = join(__dirname, '..');
const UI = join(WEB, '..', '..', 'packages', 'ui', 'src');

/** Files that may spell colours out, and why. Paths are relative to the web app. */
const LITERAL_COLOURS: Record<string, string> = {
  'components/connector-icon.tsx': 'the vendors’ own logos, in their brand colours',
  'components/sign-in-provider-icon.tsx':
    'the logos of the providers a person signs in through, in their brand colours',
  'components/renkei-mark.tsx': 'Renkei’s own mark',
  'app/apple-icon.tsx': 'the home-screen icon, an image with no stylesheet',
  'app/notification-icons/[name]/route.tsx':
    'the pictures on a system notification, images with no stylesheet',
  'app/layout.tsx': 'the browser’s own chrome colour, read before any stylesheet',
  '../../packages/ui/src/chart.tsx':
    'the chart series, checked as a set for colour-blind readers in both schemes',
  '../../packages/ui/src/phase-colours.ts':
    'the colours of a plan’s phases, a set of twenty that tells them apart under every theme',
  'app/(app)/chat/_components/voice-wave.tsx': 'the wave’s colours, a preference of its own',
  'app/(app)/chat/_components/mockup-frame.ts':
    'the white page behind a design that does not follow the theme',
  'app/(app)/chat/_components/artifact-inline.tsx': 'a document drawn in a frame of its own',
  'app/api/chat/chats/[chatId]/mockups/[toolUseId]/route.ts':
    'a page served on its own, outside the app’s stylesheet',
  'app/api/notifications/[notificationId]/open/route.ts':
    'a page served on its own, outside the app’s stylesheet',
  'app/api/upload/[slotId]/slot-page.ts': 'a page served on its own, outside the app’s stylesheet',
  'components/app-themes-editor.tsx': 'the colour field’s value when a theme has none to show',
};

const SKIPPED_DIRS = new Set(['node_modules', '.next', 'e2e', 'test-results', 'coverage']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : sources(path);
    const component = /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return component ? [path] : [];
  });
}

const name = (path: string): string => relative(WEB, path).split(sep).join('/');

/** Where the app's looks are written: its pages, its components, the shared components. */
const FILES = [join(WEB, 'app'), join(WEB, 'components'), UI].flatMap(sources);

const UTILITY =
  '(?:bg|text|border|ring|divide|outline|from|via|to|fill|stroke|decoration|placeholder|caret|accent|shadow)';
const OTHER_GREY = new RegExp(`\\b${UTILITY}-(?:slate|zinc|neutral|stone)-\\d{2,3}\\b`);
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/;
const BARE_ROUNDED = /className=.*(?<![\w-])rounded(?:-[trbl]{1,2})?(?=[\s"'`])/;

/** A line that is prose, or names a place and not a colour. */
const notStyle = (line: string): boolean =>
  /^\s*(\*|\/\/|\/\*)/.test(line) || /href=|&#|`#|['"]#['"]/.test(line);

function offenders(test: (line: string, file: string) => boolean): string[] {
  return FILES.flatMap((path) => {
    const file = name(path);
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) => (test(line, file) ? [`${file}:${index + 1}`] : []));
  });
}

describe('app themes reach every surface', () => {
  it('has components to look at', () => {
    expect(FILES.length).toBeGreaterThan(300);
  });

  it('a grey is gray-*: no slate, zinc, neutral or stone a theme would leave behind', () => {
    expect(offenders((line) => OTHER_GREY.test(line))).toEqual([]);
  });

  it('a colour is a class or a variable, not a literal hex', () => {
    expect(
      offenders((line, file) => !(file in LITERAL_COLOURS) && !notStyle(line) && HEX.test(line))
    ).toEqual([]);
  });

  it('every file excused for its literal colours still has some', () => {
    const unused = Object.keys(LITERAL_COLOURS).filter(
      (file) => !HEX.test(readFileSync(join(WEB, file), 'utf8'))
    );
    expect(unused).toEqual([]);
  });

  it('a corner reads the theme’s sizes: rounded-sm and up, never bare rounded', () => {
    expect(offenders((line) => BARE_ROUNDED.test(line))).toEqual([]);
  });

  describe('the stylesheet', () => {
    const css = readFileSync(join(WEB, 'app', 'globals.css'), 'utf8').split('\n');
    const rules = css.filter((line) => !/^\s*(\/\*|\*)/.test(line));

    it('names no second family of grey', () => {
      expect(rules.filter((line) => /--color-(slate|zinc|neutral|stone)-/.test(line))).toEqual([]);
    });

    it('spells out only its fallbacks, which a theme replaces, and white on the accent', () => {
      const literal = rules
        .filter((line) => HEX.test(line))
        .filter((line) => !/^\s*--(background|foreground|border|muted):/.test(line))
        .filter((line) => !/^\s*color: #fff;$/.test(line));
      expect(literal).toEqual([]);
    });

    it('sets text in the theme’s font and at the theme’s size', () => {
      const sheet = css.join('\n');
      expect(sheet).toContain('font-family: var(--app-font, Arial, Helvetica, sans-serif);');
      expect(sheet).toContain('font-size: calc(100% * var(--app-scale, 1));');
    });
  });
});
