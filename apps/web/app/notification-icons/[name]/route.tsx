/**
 * The pictures an OS banner wears (`pushIcon`, @renkei/notifications):
 * a code chat, a deployment that worked or failed, a merged pull request.
 * Drawn here as PNGs from the app's own glyphs, because a system
 * notification does not take an SVG — it falls back to the app's mark,
 * which says nothing of what happened. Static and open to anyone: the
 * browser fetches them for the banner, with no page behind it.
 */

import { ImageResponse } from 'next/og';
import { NOTICE_ICONS, type NoticeIcon } from '@renkei/notifications/pure';
import { ICONS } from '@/components/icons';

const SIZE = 192;

/** White glyph on a solid tile, so it reads on a light banner and a dark one. */
const DRAWN: Record<NoticeIcon, { path: string; tile: string }> = {
  code: { path: ICONS.code, tile: '#2563eb' },
  success: { path: ICONS.check, tile: '#16a34a' },
  failure: { path: ICONS.close, tile: '#dc2626' },
  warning: { path: ICONS.warning, tile: '#d97706' },
  merged: { path: ICONS.gitMerge, tile: '#16a34a' },
  'pull-request': { path: ICONS.gitPullRequest, tile: '#2563eb' },
};

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams(): { name: string }[] {
  return NOTICE_ICONS.map((name) => ({ name }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> }
): Promise<Response> {
  const { name } = await params;
  const icon = NOTICE_ICONS.find((known) => known === name);
  if (!icon) return new Response('Not found', { status: 404 });
  const { path, tile } = DRAWN[icon];
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: tile,
        borderRadius: 40,
      }}
    >
      <svg
        width="120"
        height="120"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={path} />
      </svg>
    </div>,
    { width: SIZE, height: SIZE }
  );
}
