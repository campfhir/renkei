'use client';

/**
 * invariant: text is tracked by position in the turn's concatenated prose,
 * so a snapshot that re-sends the same rows never re-speaks them, and a
 * tool call in the middle of a reply (a new assistant row) simply
 * continues the count.
 */

import { useEffect, useRef } from 'react';
import type { ChatMessageView } from '@/lib/chat/views';
import { takeSpeakable } from './sentences';
import type { SpeechQueue } from './speech-queue';

export const LIVE_REPLY_OWNER = 'live';

export function replyProse(messages: ChatMessageView[], turnId: string): string {
  const parts: string[] = [];
  for (const message of messages) {
    if (message.turnId !== turnId || message.role !== 'assistant') continue;
    for (const block of message.blocks) {
      if (block.type === 'text') parts.push(block.text);
    }
  }
  // why: a block boundary is a paragraph boundary for the voice.
  return parts.join('\n\n');
}

export function useReplySpeech({
  queue,
  enabled,
  messages,
  activeTurnId,
}: {
  queue: SpeechQueue | null;
  /** invariant: the preference to read replies aloud, or voice mode being open. */
  enabled: boolean;
  messages: ChatMessageView[];
  /** invariant: null once the turn ends. */
  activeTurnId: string | null;
}): void {
  const followed = useRef<{ turnId: string; spoken: number } | null>(null);

  useEffect(() => {
    if (!queue) return;
    if (!enabled) {
      if (followed.current) {
        followed.current = null;
        if (queue.owner === LIVE_REPLY_OWNER) queue.stop();
      }
      return;
    }

    if (activeTurnId && followed.current?.turnId !== activeTurnId) {
      followed.current = { turnId: activeTurnId, spoken: 0 };
      queue.begin(LIVE_REPLY_OWNER);
    }
    const current = followed.current;
    if (!current) return;
    if (queue.owner !== LIVE_REPLY_OWNER) {
      // why: something else (a Listen button, a stop) took the queue, so this
      // reply is no longer being read.
      followed.current = null;
      return;
    }
    const prose = replyProse(messages, current.turnId);
    if (prose.length < current.spoken) current.spoken = prose.length;
    const ended = activeTurnId !== current.turnId;
    // why: with nothing spoken yet, the first clause is enough to start on
    // (sentences.ts), so the reply is heard before its first sentence ends.
    const { chunks, rest } = takeSpeakable(prose.slice(current.spoken), {
      final: ended,
      first: current.spoken === 0,
    });
    for (const chunk of chunks) queue.enqueue(chunk);
    current.spoken = prose.length - rest.length;
    if (ended) {
      queue.finish();
      followed.current = null;
    }
  }, [queue, enabled, messages, activeTurnId]);
}
