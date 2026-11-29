'use client';

/**
 * How full the conversation's context is, as a small ring inside the model
 * picker's button: tokens the next request will carry (the server's
 * estimate, which drops after a compaction) against the selected model's
 * context window. Without a recorded window there is nothing to measure
 * against, so the picker draws none. The exact counts are in the tooltip
 * and in the picker's menu. What it shows is context-meter.model.ts,
 * tested in node.
 */

import type { MeterTone, MeterView } from './context-meter.model';

const RADIUS = 7;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** The ring's colour, and the bar's in the picker's menu. */
export const METER_TONE: Record<MeterTone, string> = {
  normal: 'text-blue-500',
  warning: 'text-amber-500',
  full: 'text-red-500',
};

export default function ContextMeter({ view }: { view: MeterView }) {
  const { fraction, percent, title } = view;

  return (
    <span
      data-testid="context-meter"
      role="progressbar"
      aria-label="Context used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={title}
      title={title}
      className="flex h-4 w-4 shrink-0 items-center justify-center"
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4 -rotate-90" aria-hidden="true">
        <circle
          cx="10"
          cy="10"
          r={RADIUS}
          fill="none"
          strokeWidth="3"
          className="stroke-gray-200 dark:stroke-gray-700"
        />
        <circle
          cx="10"
          cy="10"
          r={RADIUS}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
          className={METER_TONE[view.tone]}
        />
      </svg>
    </span>
  );
}
