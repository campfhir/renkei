import type { MetadataRoute } from 'next';

export function buildManifest(startUrl: string): MetadataRoute.Manifest {
  return {
    name: 'Renkei',
    short_name: 'Renkei',
    description:
      'A permission-aware knowledge and action layer over the tools your organization already uses.',
    start_url: startUrl,
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
