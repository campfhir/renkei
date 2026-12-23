import type { ReactNode } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { GLYPH_TONE_CLASS, notificationGlyph } from '@/lib/notifications/glyph';

/** A notification's own glyph, or `fallback` for one that has none (lib/notifications/glyph.ts). */
export default function NotificationGlyphIcon({
  row,
  className,
  fallback,
}: {
  row: { kind: string; meta: unknown };
  className: string;
  fallback: ReactNode;
}) {
  const glyph = notificationGlyph(row);
  if (!glyph) return fallback;
  return (
    <span
      data-notification-icon={glyph.icon}
      title={glyph.title}
      className={GLYPH_TONE_CLASS[glyph.tone]}
    >
      <Icon path={ICONS[glyph.icon]} className={className} />
    </span>
  );
}
