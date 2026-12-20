/**
 * What migration 254 seeds is what a save would accept: a seed that no
 * longer read, or a theme that failed the contrast check, would leave
 * every organization with a list its editor refuses to save again.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { checkOrgAppThemes } from './app-themes';
import { getOrgAppThemes } from './index';

describe('the seeded app themes', () => {
  useTestDataStore();

  it('are seven themes a save accepts, with Renkei the default', async () => {
    const stored = await getDataStore().settings.get('app_themes');
    const checked = checkOrgAppThemes(stored);
    if (!checked.ok) throw new Error(checked.error);
    expect(checked.value.themes.map((theme) => theme.name)).toEqual([
      'Renkei',
      'Slate',
      'Sand',
      'Evergreen',
      'Graphite',
      'Plum',
      'High contrast',
    ]);
    expect(checked.value.default).toBe('renkei');
  });

  it('are six fonts and four spacings, the defaults the app as it was', async () => {
    const checked = checkOrgAppThemes(await getDataStore().settings.get('app_themes'));
    if (!checked.ok) throw new Error(checked.error);
    expect(checked.value.fonts.map((font) => font.name)).toEqual([
      'Standard',
      'Geist',
      'Inter',
      'System',
      'Humanist',
      'Serif',
    ]);
    expect(checked.value.defaultFont).toBe('standard');
    expect(checked.value.densities.map((density) => density.name)).toEqual([
      'Compact',
      'Comfortable',
      'Spacious',
      'Large',
    ]);
    expect(checked.value.defaultDensity).toBe('comfortable');
  });

  it('are what the organization reads', async () => {
    const org = await getOrgAppThemes({ fresh: true });
    expect(org.themes).toHaveLength(7);
    expect(org.default).toBe('renkei');
    expect(org.fonts).toHaveLength(6);
    expect(org.densities).toHaveLength(4);
  });
});
