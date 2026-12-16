'use client';

/**
 * why: with no sound behind it (thinking, or nothing to measure) the wave
 * still moves, slowly, so the screen never looks frozen.
 */

import { useEffect, useRef } from 'react';
import type { VoiceAccent } from '@renkei/user-prefs/prefs';
import type { LevelSource } from '@/lib/voice/levels';

export type WaveAccent = VoiceAccent;

export const WAVE_ACCENTS: { id: WaveAccent; label: string; colors: string[] }[] = [
  {
    id: 'rainbow',
    label: 'Rainbow',
    colors: ['#F43F5E', '#F59E0B', '#22C55E', '#0EA5E9', '#8B5CF6', '#EC4899'],
  },
  { id: 'blue', label: 'Blue', colors: ['#38BDF8', '#2563EB', '#1D4ED8'] },
  { id: 'violet', label: 'Violet', colors: ['#C084FC', '#7C3AED', '#6D28D9'] },
  { id: 'emerald', label: 'Emerald', colors: ['#6EE7B7', '#059669', '#047857'] },
  { id: 'amber', label: 'Amber', colors: ['#FCD34D', '#F59E0B', '#D97706'] },
  { id: 'rose', label: 'Rose', colors: ['#FDA4AF', '#E11D48', '#BE123C'] },
];

export function accentColors(accent: WaveAccent): string[] {
  return (WAVE_ACCENTS.find((entry) => entry.id === accent) ?? WAVE_ACCENTS[0]).colors;
}

export type WaveTone = 'listening' | 'speaking' | 'thinking' | 'idle';

export default function VoiceWave({
  levels,
  tone,
  accent,
  width = 320,
  height = 160,
  className,
}: {
  /** invariant: the microphone while listening, the speaker while speaking; null for none. */
  levels: LevelSource | null;
  tone: WaveTone;
  accent: WaveAccent;
  width?: number;
  height?: number;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  // why: the animation loop reads the latest inputs here without restarting.
  // The level arrives by subscription, never through a render.
  const inputs = useRef({ level: 0, tone, accent });
  inputs.current.tone = tone;
  inputs.current.accent = accent;
  useEffect(() => {
    if (!levels) {
      inputs.current.level = 0;
      return;
    }
    const unsubscribe = levels.subscribeLevel((level) => {
      inputs.current.level = level;
    });
    return () => {
      unsubscribe();
      inputs.current.level = 0;
    };
  }, [levels]);

  useEffect(() => {
    const element = canvas.current;
    const halo = glow.current;
    if (!element || !halo) return;
    const context = element.getContext('2d');
    if (!context) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    element.width = width * scale;
    element.height = height * scale;
    context.scale(scale, scale);

    let smoothed = 0;
    let phase = 0;
    let frame = 0;
    let last = performance.now();

    const draw = (now: number) => {
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { level: target, tone: currentTone, accent: currentAccent } = inputs.current;
      // why: a meter: quick to rise, slower to fall.
      const wanted = Math.min(1, Math.max(0, target));
      smoothed += (wanted - smoothed) * (wanted > smoothed ? 0.35 : 0.08);
      // why: with no sound the wave idles: quickly while thinking, barely at
      // all when idle.
      const idle = currentTone === 'thinking' ? 0.14 : currentTone === 'idle' ? 0.05 : 0.08;
      const amplitude = idle + smoothed * 0.9;
      const speed = reduceMotion
        ? 0
        : currentTone === 'thinking'
          ? 2.4
          : currentTone === 'speaking'
            ? 3.2 + smoothed * 3
            : 1.6 + smoothed * 2;
      phase += elapsed * speed;

      const colors = accentColors(currentAccent);
      const gradient = context.createLinearGradient(0, 0, width, 0);
      colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));

      context.clearRect(0, 0, width, height);
      const middle = height / 2;
      const layers = [
        { frequency: 1.0, offset: 0, weight: 1, alpha: 0.95, line: 3 },
        { frequency: 1.6, offset: 1.3, weight: 0.65, alpha: 0.55, line: 2 },
        { frequency: 2.3, offset: 2.9, weight: 0.4, alpha: 0.35, line: 1.5 },
      ];
      for (const layer of layers) {
        context.beginPath();
        for (let x = 0; x <= width; x += 2) {
          const t = x / width;
          // why: feathered ends: the wave tapers to nothing at both edges.
          const envelope = Math.sin(Math.PI * t) ** 1.4;
          const y =
            middle +
            Math.sin(t * Math.PI * 2 * layer.frequency + phase * layer.frequency + layer.offset) *
              amplitude *
              layer.weight *
              envelope *
              (height / 2 - 6);
          if (x === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.strokeStyle = gradient;
        context.globalAlpha = layer.alpha;
        context.lineWidth = layer.line;
        context.lineCap = 'round';
        context.stroke();
      }
      context.globalAlpha = 1;

      const swell =
        0.75 + smoothed * 0.6 + (currentTone === 'thinking' ? Math.sin(phase) * 0.06 : 0);
      halo.style.transform = `scale(${swell.toFixed(3)})`;
      halo.style.opacity = (0.35 + smoothed * 0.55).toFixed(3);
      halo.style.background = `radial-gradient(closest-side, ${colors[Math.floor(colors.length / 2)]} 0%, ${colors[0]} 45%, transparent 100%)`;

      if (!reduceMotion || smoothed > 0.01) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [width, height]);

  return (
    // why: fixed size and contained: however the glow swells or the wave
    // moves, nothing outside this box is laid out again.
    <div
      className={`voice-wave relative flex items-center justify-center ${className ?? ''}`}
      style={{ width, height }}
      aria-hidden="true"
    >
      <div
        ref={glow}
        className="voice-glow pointer-events-none absolute inset-0 rounded-full"
        style={{ filter: `blur(${Math.round(height / 5)}px)` }}
      />
      <canvas ref={canvas} style={{ width, height }} className="relative" />
    </div>
  );
}

/**
 * why: anchored on the centre line, so each bar grows up and down like a
 * waveform rather than rising from a floor.
 *
 * invariant: nothing here reaches the layout. The box is a fixed 20×20 and
 * contained, and the bars move by transform alone, set straight on the
 * elements from the level subscription: no render, no reflow, no baseline for
 * a button to follow.
 */
export function VoiceWaveIcon({
  levels,
  accent,
  className,
}: {
  /** invariant: null lets the bars dance on their own. */
  levels?: LevelSource | null;
  accent: WaveAccent;
  className?: string;
}) {
  const colors = accentColors(accent);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    if (!levels) return;
    let smoothed = 0;
    const unsubscribe = levels.subscribeLevel((level) => {
      const wanted = Math.min(1, Math.max(0, level));
      smoothed += (wanted - smoothed) * (wanted > smoothed ? 0.5 : 0.15);
      BAR_HEIGHTS.forEach((base, index) => {
        const bar = bars.current[index];
        if (!bar) return;
        // why: never past the bar's own resting height: the box is the
        // ceiling.
        const scale = Math.min(1, base * (0.25 + smoothed * 1.1)) / base;
        bar.style.transform = `scaleY(${Math.max(0.15, scale).toFixed(3)})`;
      });
    });
    return () => {
      unsubscribe();
      for (const bar of bars.current) if (bar) bar.style.transform = '';
    };
  }, [levels]);
  return (
    <span className={`voice-bars ${className ?? ''}`} aria-hidden="true">
      {BAR_HEIGHTS.map((base, index) => (
        <span
          key={index}
          ref={(element) => {
            bars.current[index] = element;
          }}
          className={levels ? 'voice-bar' : 'voice-bar voice-bar-dance'}
          style={{
            background: colors[index % colors.length],
            animationDelay: `${index * 0.12}s`,
            height: `${base * 100}%`,
          }}
        />
      ))}
    </span>
  );
}

/** invariant: each bar's resting height, as a share of the box. */
const BAR_HEIGHTS = [0.45, 0.8, 1, 0.7, 0.5];
