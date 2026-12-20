/**
 * The themes migration 254 seeds are themes a save would accept: a seed
 * that no longer read, or that failed the contrast check, would leave
 * every organization with a theme its editor refuses to save again.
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
      'Stone',
      'Evergreen',
      'Graphite',
      'Plum',
      'High contrast',
    ]);
    expect(checked.value.default).toBe('renkei');
  });

  it('are what the organization reads', async () => {
    const org = await getOrgAppThemes({ fresh: true });
    expect(org.themes).toHaveLength(7);
    expect(org.default).toBe('renkei');
  });
});
