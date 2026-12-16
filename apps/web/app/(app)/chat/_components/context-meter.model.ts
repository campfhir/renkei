/** example: 950, 42k, 1.5M. */
export function compact(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(tokens);
}

export type MeterTone = 'normal' | 'warning' | 'full';

export interface MeterView {
  /** invariant: 0 to 1; a conversation past its window shows a full ring. */
  fraction: number;
  percent: number;
  tone: MeterTone;
  /** example: "Context: 42k of 200k tokens (21%)" */
  title: string;
  /** example: "42k of 200k tokens (21%)", for under a "Context" label. */
  detail: string;
}

export function meterView(tokens: number | null, contextWindow: number | null): MeterView | null {
  if (tokens === null || contextWindow === null) return null;
  const fraction = Math.min(tokens / contextWindow, 1);
  const percent = Math.round(fraction * 100);
  const tone: MeterTone = fraction >= 0.9 ? 'full' : fraction >= 0.75 ? 'warning' : 'normal';
  const detail = `${compact(tokens)} of ${compact(contextWindow)} tokens (${percent}%)`;
  return { fraction, percent, tone, title: `Context: ${detail}`, detail };
}
