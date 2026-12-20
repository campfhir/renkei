/**
 * App themes as the app keeps and draws them: what is a theme, which
 * themes are refused for being hard to read, whose theme a person is
 * shown, and the stylesheet a theme becomes.
 */

import {
  appThemeCss,
  appThemeProblems,
  buildRamp,
  checkOrgAppThemes,
  contrast,
  fontFamilyCss,
  parseAppTheme,
  parseAppThemePick,
  parseOrgAppThemes,
  resolveAppTheme,
  themeColorHex,
  type AppTheme,
  type AppThemeColors,
} from './app-themes';

const GREYS = [
  '#f9fafb',
  '#f3f4f6',
  '#e5e7eb',
  '#d1d5db',
  '#9ca3af',
  '#6b7280',
  '#4b5563',
  '#374151',
  '#1f2937',
  '#111827',
  '#030712',
];
const BLUES = [
  '#eff6ff',
  '#dbeafe',
  '#bfdbfe',
  '#93c5fd',
  '#60a5fa',
  '#3b82f6',
  '#2563eb',
  '#1d4ed8',
  '#1e40af',
  '#1e3a8a',
  '#172554',
];

const colors = (over: Partial<AppThemeColors> = {}): AppThemeColors => ({
  neutral: GREYS,
  accent: BLUES,
  white: '#ffffff',
  black: '#000000',
  page: '#ffffff',
  text: '#171717',
  ...over,
});

const theme = (over: Partial<AppTheme> = {}): AppTheme => ({
  id: 'plain',
  name: 'Plain',
  description: 'Greys and a blue.',
  light: colors(),
  dark: colors({ page: '#0a0a0a', text: '#ededed' }),
  fonts: { sans: ['Arial', 'sans-serif'], mono: ['Geist Mono', 'monospace'] },
  density: { scale: 1, spacing: 1 },
  radius: 1,
  ...over,
});

describe('a colour', () => {
  it('is a six-digit hex or an oklch() as Tailwind writes its palette', () => {
    expect(themeColorHex('#2563EB')).toBe('#2563eb');
    expect(themeColorHex('oklch(100% 0 0)')).toBe('#ffffff');
    expect(themeColorHex('oklch(0% 0 0)')).toBe('#000000');
    // Tailwind's blue-600, to the nearest step a screen shows.
    expect(themeColorHex('oklch(54.6% 0.245 262.881)')).toBe('#155dfc');
  });

  it('is nothing else: a name, a short hex, a url, a rule', () => {
    for (const value of ['red', '#fff', 'url(x)', '#12345g', 'oklch(50% 0 0);}', '']) {
      expect(themeColorHex(value)).toBeNull();
    }
  });

  it('contrasts with another by the WCAG measure', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
  });
});

describe('a ramp built from one colour', () => {
  it('has eleven stops of that colour, running from light to dark', () => {
    const ramp = buildRamp('#0f766e');
    expect(ramp).toHaveLength(11);
    expect(appThemeProblems(theme({ light: colors({ accent: ramp ?? [] }) }))).toEqual([]);
  });

  it('carries white words on its 600 whatever the hue', () => {
    for (const base of ['#facc15', '#22d3ee', '#84cc16', '#f472b6', '#2563eb', '#737373']) {
      const ramp = buildRamp(base) ?? [];
      expect(contrast('#ffffff', ramp[6] ?? '')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is not built from what is not a colour', () => {
    expect(buildRamp('teal')).toBeNull();
  });
});

describe('a theme as the app keeps it', () => {
  it('reads back as it was written', () => {
    expect(parseAppTheme(theme())).toEqual(theme());
  });

  it('trims its name and keeps a description to its length', () => {
    const read = parseAppTheme({ ...theme(), name: '  Plain ', description: 'x'.repeat(400) });
    expect(read?.name).toBe('Plain');
    expect(read?.description).toHaveLength(160);
  });

  it('is not a theme with a ramp of ten, a colour by name, or no dark colours', () => {
    expect(parseAppTheme(theme({ light: colors({ accent: BLUES.slice(1) }) }))).toBeNull();
    expect(parseAppTheme(theme({ light: colors({ white: 'white' }) }))).toBeNull();
    expect(parseAppTheme({ ...theme(), dark: undefined })).toBeNull();
  });

  it('is not a theme with an id of capitals, no name, or a font that is not a name', () => {
    expect(parseAppTheme(theme({ id: 'Plain' }))).toBeNull();
    expect(parseAppTheme(theme({ name: ' ' }))).toBeNull();
    for (const family of ['Arial; color: red', 'url(evil)', 'a}b', '']) {
      expect(parseAppTheme(theme({ fonts: { sans: [family], mono: ['monospace'] } }))).toBeNull();
    }
  });

  it('is not a theme sized, spaced or rounded past what a page survives', () => {
    expect(parseAppTheme(theme({ density: { scale: 2, spacing: 1 } }))).toBeNull();
    expect(parseAppTheme(theme({ density: { scale: 1, spacing: 0.2 } }))).toBeNull();
    expect(parseAppTheme(theme({ radius: 5 }))).toBeNull();
  });
});

describe('a theme that is hard to read', () => {
  it('says nothing of a theme whose text stands out', () => {
    expect(appThemeProblems(theme())).toEqual([]);
  });

  it('names a link too pale for a card, and by how much', () => {
    const pale = [...BLUES];
    pale[6] = '#60a5fa';
    expect(appThemeProblems(theme({ light: colors({ accent: pale }) }))).toEqual([
      'light: the accent must run from light (50) to dark (950).',
      'light: a link (accent 600) on a card has a contrast of 2.5; it needs 4.5.',
    ]);
  });

  it('names a button whose words would not show on a dark page', () => {
    const bright = [...BLUES];
    bright[6] = '#4f8ff7';
    expect(appThemeProblems(theme({ dark: colors({ accent: bright }) }))).toContain(
      'dark: a button’s label (white on accent 600) has a contrast of 3.2; it needs 4.5.'
    );
  });

  it('names greys that run the wrong way, and a white that is not light', () => {
    const problems = appThemeProblems(
      theme({ light: colors({ neutral: [...GREYS].reverse(), white: '#808080' }) })
    );
    expect(problems).toContain('light: the greys must run from light (50) to dark (950).');
    expect(problems).toContain('light: white is too dark to be the lightest colour.');
  });
});

describe('the organization’s themes', () => {
  const two = { themes: [theme(), theme({ id: 'other', name: 'Other' })], default: 'other' };

  it('are saved whole when every theme reads and the default is one of them', () => {
    expect(checkOrgAppThemes(two)).toEqual({ ok: true, value: two });
  });

  it('are refused without a theme, with two alike, or with a default that is not theirs', () => {
    expect(checkOrgAppThemes({ themes: [], default: null })).toEqual({
      ok: false,
      error: 'Keep at least one theme.',
    });
    expect(checkOrgAppThemes({ themes: [theme(), theme()], default: 'plain' })).toEqual({
      ok: false,
      error: 'Two themes have the id plain.',
    });
    expect(
      checkOrgAppThemes({ themes: [theme(), theme({ id: 'b', name: 'plain' })], default: 'b' })
    ).toEqual({ ok: false, error: 'Two themes are named plain.' });
    expect(checkOrgAppThemes({ ...two, default: 'gone' })).toEqual({
      ok: false,
      error: 'The default must be one of the themes.',
    });
  });

  it('are refused, naming the theme, when one is hard to read or not whole', () => {
    const pale = theme({ light: colors({ text: '#bbbbbb' }) });
    expect(checkOrgAppThemes({ themes: [pale], default: 'plain' })).toEqual({
      ok: false,
      error:
        '“Plain” is hard to read. light: the page’s own text on the page has a contrast of 1.9; it needs 7.',
    });
    const broken = { ...theme(), fonts: null };
    expect(checkOrgAppThemes({ themes: [broken], default: 'plain' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('“Plain” is not a whole theme'),
    });
  });

  it('as stored drop what is not a theme and a default that is gone', () => {
    expect(parseOrgAppThemes({ themes: [theme(), { id: 'x' }], default: 'x' })).toEqual({
      themes: [theme()],
      default: null,
    });
    expect(parseOrgAppThemes(null)).toEqual({ themes: [], default: null });
  });
});

describe('the theme a person is shown', () => {
  const org = { themes: [theme(), theme({ id: 'other', name: 'Other' })], default: 'other' };

  it('is their pick', () => {
    expect(resolveAppTheme(org, 'plain')?.id).toBe('plain');
  });

  it('is the organization’s default when they have not picked, or their pick is gone', () => {
    expect(resolveAppTheme(org, null)?.id).toBe('other');
    expect(resolveAppTheme(org, 'deleted')?.id).toBe('other');
  });

  it('is the first theme when the default is gone too, and none when there are no themes', () => {
    expect(resolveAppTheme({ ...org, default: null }, null)?.id).toBe('plain');
    expect(resolveAppTheme({ themes: [], default: null }, 'plain')).toBeNull();
  });

  it('is picked by a theme’s id and nothing else', () => {
    expect(parseAppThemePick('high-contrast')).toBe('high-contrast');
    expect(parseAppThemePick('org:High Contrast')).toBeNull();
    expect(parseAppThemePick(7)).toBeNull();
  });
});

describe('the stylesheet a theme becomes', () => {
  it('lists fonts as CSS does: bundled by variable, keywords bare, spaced names quoted', () => {
    expect(fontFamilyCss(['Geist', 'Segoe UI', 'Arial', 'Sans-Serif'])).toBe(
      'var(--font-geist-sans), "Segoe UI", Arial, sans-serif'
    );
    expect(fontFamilyCss(['Geist Mono', 'monospace'])).toBe('var(--font-geist-mono), monospace');
  });

  it('gives Tailwind’s greys, blues, spacing, corners and fonts the theme’s values', () => {
    const css = appThemeCss(theme({ density: { scale: 0.9375, spacing: 0.9 }, radius: 0.5 }));
    expect(css).toContain(':root{--app-font:Arial, sans-serif;');
    expect(css).toContain('--font-mono:var(--font-geist-mono), monospace;');
    expect(css).toContain('--app-scale:0.9375;--spacing:0.225rem;');
    expect(css).toContain('--radius-md:0.1875rem;');
    expect(css).toContain('--color-gray-50:#f9fafb;');
    expect(css).toContain('--color-blue-600:#2563eb;');
    expect(css).toContain('--background:#ffffff;--foreground:#171717;--border:#e5e7eb;');
  });

  it('draws the dark colours where the app draws dark: by data-theme, else by the system', () => {
    const css = appThemeCss(theme());
    const [, system, chosen] = css.split('\n');
    expect(system).toMatch(
      /^@media \(prefers-color-scheme: dark\)\{:root:not\(\[data-theme='light'\]\)\{/
    );
    expect(chosen).toMatch(/^:root\[data-theme='dark'\]\{/);
    for (const rule of [system, chosen]) {
      expect(rule).toContain('--background:#0a0a0a;--foreground:#ededed;--border:#1f2937;');
    }
  });
});
