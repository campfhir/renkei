'use client';

/**
 * Home's own speaker: the briefing read aloud on the page, held, carried
 * on and stopped, and the speaker handed to a chat when it is to be talked
 * through. What the buttons show is home.model.ts's.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { VoiceAvailability } from '@/lib/voice/availability';
import { getAudioOutput } from '@/lib/voice/device-settings';
import {
  askForSpokenBriefing,
  handOverBriefing,
  readBriefingAloud,
} from '@/lib/voice/spoken-briefing';
import { SpeechQueue, type SpeechQueueState } from '@/lib/voice/speech-queue';

export function useBriefingVoice(
  voice: VoiceAvailability | null,
  on: { state: (state: SpeechQueueState) => void; failed: (problem: string) => void }
) {
  const speaker = useRef<{ queue: SpeechQueue; unsubscribe: () => void } | null>(null);
  // Counts the presses, so words that come back after Stop are not read.
  const press = useRef(0);
  const latest = useRef(on);
  latest.current = on;

  const stop = useCallback(() => {
    press.current += 1;
    speaker.current?.queue.stop();
    latest.current.state('idle');
  }, []);

  useEffect(
    () => () => {
      press.current += 1;
      speaker.current?.unsubscribe();
      speaker.current?.queue.dispose();
      speaker.current = null;
    },
    []
  );

  /** From a press: the speaker, made on the first one, with the browser's leave to sound. */
  function open(): SpeechQueue {
    if (!speaker.current) {
      const queue = new SpeechQueue((message) => latest.current.failed(message));
      const unsubscribe = queue.subscribe((state) => latest.current.state(state));
      speaker.current = { queue, unsubscribe };
    }
    const { queue } = speaker.current;
    queue.setOutputDevice(getAudioOutput());
    if (voice) {
      const { prefs, defaultLocale } = voice;
      queue.configure({
        voice: prefs.voice,
        rate: prefs.rate,
        locale: prefs.locale ?? defaultLocale,
      });
    }
    queue.prime();
    return queue;
  }

  async function listen() {
    const queue = open();
    const mine = (press.current += 1);
    const { data, error } = await askForSpokenBriefing();
    if (mine !== press.current) return;
    if (data) readBriefingAloud(queue, `${data.greeting} ${data.script}`);
    else latest.current.failed(error ?? 'Your briefing could not be read aloud.');
  }

  /**
   * Begin a conversation about it: silence here, the words asked for, and
   * a way to give both to the chat once there is one.
   */
  function talk(): (chatId: string) => void {
    stop();
    const queue = open();
    const words = askForSpokenBriefing();
    return (chatId) => {
      speaker.current?.unsubscribe();
      speaker.current = null;
      handOverBriefing({ chatId, queue, words });
    };
  }

  return {
    listen,
    talk,
    stop,
    pause: () => speaker.current?.queue.pause(),
    resume: () => speaker.current?.queue.resume(),
  };
}
