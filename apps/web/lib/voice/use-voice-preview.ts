'use client';

/**
 * why: the sample plays through a speech queue of its own so it never
 * disturbs a reply being read.
 *
 * invariant: null as the voice is the org's default; its key is the empty
 * string. `previewing` names the voice playing.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { samplePhrase } from './sample-phrase';
import { SpeechQueue } from './speech-queue';

export const DEFAULT_VOICE_KEY = '';

export function useVoicePreview(options: {
  rate: number;
  /** invariant: null for the default speaker. */
  outputDevice?: string | null;
  /** why: called as a sample starts, so the caller can stop a reply being read. */
  onBeforePlay?: () => void;
}): {
  previewing: string | null;
  error: string | null;
  preview: (voice: string | null, locale: string) => void;
  stop: () => void;
} {
  const { rate, outputDevice = null, onBeforePlay } = options;
  const queueRef = useRef<SpeechQueue | null>(null);
  const playingRef = useRef<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const queue = new SpeechQueue(setError);
    const unsubscribe = queue.subscribe((state) => {
      if (state !== 'idle') return;
      playingRef.current = null;
      setPreviewing(null);
    });
    queueRef.current = queue;
    return () => {
      unsubscribe();
      queue.dispose();
      queueRef.current = null;
    };
  }, []);
  useEffect(() => {
    queueRef.current?.setOutputDevice(outputDevice);
  }, [outputDevice]);

  const stop = useCallback(() => {
    queueRef.current?.stop();
    playingRef.current = null;
    setPreviewing(null);
  }, []);

  const preview = useCallback(
    (voice: string | null, locale: string) => {
      const queue = queueRef.current;
      if (!queue) return;
      const key = voice ?? DEFAULT_VOICE_KEY;
      if (playingRef.current === key) {
        stop();
        return;
      }
      onBeforePlay?.();
      setError(null);
      queue.configure({ voice, rate, locale });
      queue.prime();
      // why: begin() silences what was playing, which reads as idle for a
      // moment; the playing mark is set only once the piece is queued.
      queue.begin('preview');
      queue.enqueue(samplePhrase(locale));
      queue.finish();
      playingRef.current = key;
      setPreviewing(key);
    },
    [rate, onBeforePlay, stop]
  );

  return { previewing, error, preview, stop };
}
