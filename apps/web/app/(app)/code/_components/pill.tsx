/**
 * A small colored status badge — state (open/merged/success/failure…),
 * counts, on/off — shared across the Code pages' cards and detail
 * pages instead of each one carrying its own copy.
 */

import type { ReactNode } from 'react';
import { badgeToneClass } from '@renkei/ui';

const TONES = {
  green: badgeToneClass('green'),
  blue: badgeToneClass('blue'),
  red: badgeToneClass('red'),
  gray: badgeToneClass(),
  amber: badgeToneClass('amber'),
  purple: badgeToneClass('purple'),
} as const;

export type PillTone = keyof typeof TONES;

export default function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return (
    <span
      className={`rounded-sm px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
