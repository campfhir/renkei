import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const stored = {
  sign_in_logos: [
    {
      theme: 'dark',
      content_type: 'image/svg+xml',
      data: 'ZGFyaw==',
      updated_at: new Date('2026-02-01T00:00:00Z'),
    },
    {
      theme: 'light',
      content_type: 'image/png',
      data: 'bGlnaHQ=',
      updated_at: new Date('2026-01-01T00:00:00Z'),
    },
  ],
};

export const signInLogoScenarios: Scenario<DataStore>[] = [
  {
    method: 'signInLogos.list',
    name: 'light first, without the pictures',
    fixture: stored,
    run: (store) => store.signInLogos.list(),
  },
  {
    method: 'signInLogos.get',
    name: 'the picture of one theme, and null where there is none',
    fixture: { sign_in_logos: [stored.sign_in_logos[1]] },
    run: async (store) => [
      await store.signInLogos.get('light'),
      await store.signInLogos.get('dark'),
    ],
  },
  {
    method: 'signInLogos.set',
    name: 'a new logo takes the place of the theme’s last',
    fixture: stored,
    run: async (store) => {
      await store.signInLogos.set({
        theme: 'light',
        contentType: 'image/webp',
        data: 'bmV3',
        updatedAt: new Date('2026-03-01T00:00:00Z'),
      });
      return [await store.signInLogos.get('light'), await store.signInLogos.list()];
    },
  },
  {
    method: 'signInLogos.remove',
    name: 'a removed logo is gone, and removing it again says so',
    fixture: stored,
    run: async (store) => [
      await store.signInLogos.remove('dark'),
      await store.signInLogos.remove('dark'),
      await store.signInLogos.list(),
    ],
  },
];
