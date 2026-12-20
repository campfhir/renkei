'use client';

/**
 * What a mockup's document says to the page that frames it, and the one
 * hook that listens (lib/mockups/document.ts's HOST_SCRIPT is the other
 * end). The card and the fullscreen viewer each frame the same document,
 * and both need the same things: how tall it is, the zoom and Escape the
 * frame would otherwise swallow while the mockup has the keyboard or the
 * trackpad, a question the mockup offers the chat, and an error its code
 * threw.
 *
 * Every message is checked against `event.source`, so only the frame this
 * component holds can speak to it; the frame has an opaque origin, so its
 * origin is no help.
 */

import { useEffect, type RefObject } from 'react';
import { isRecord } from '@renkei/guards';
import { cardErrorText } from '@/lib/chat/card-errors';
import { MOCKUP_MESSAGE_SOURCE, offeredQuestion } from '@/lib/mockups/message';
import { followsTheme, type MockupRequest, type MockupTheme } from '@/lib/mockups/request';
import { useMonacoDark } from '@/lib/monaco/use-dark-theme';

export type FrameMessage =
  | { type: 'size'; height: number }
  | { type: 'zoom'; deltaY: number }
  | { type: 'zoom-step'; direction: -1 | 0 | 1 }
  | { type: 'escape' }
  /** The mockup offers the chat a question (`renkei.ask`), already made safe to show. */
  | { type: 'ask'; text: string }
  /** The mockup's code threw: what it said, already made safe to tell the model. */
  | { type: 'error'; text: string };

/** How short and how tall a frame may be made to fit its document. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data)) return null;
  const { source, type, height, deltaY, direction, text } = data;
  if (source !== MOCKUP_MESSAGE_SOURCE) return null;
  if (type === 'size' && typeof height === 'number' && Number.isFinite(height)) {
    return { type: 'size', height };
  }
  if (type === 'zoom' && typeof deltaY === 'number' && Number.isFinite(deltaY)) {
    return { type: 'zoom', deltaY };
  }
  if (type === 'zoom-step' && (direction === -1 || direction === 0 || direction === 1)) {
    return { type: 'zoom-step', direction };
  }
  if (type === 'escape') return { type: 'escape' };
  if (type === 'ask') {
    const question = offeredQuestion(text);
    return question === null ? null : { type: 'ask', text: question };
  }
  if (type === 'error') {
    const error = cardErrorText(text);
    return error === null ? null : { type: 'error', text: error };
  }
  return null;
}

export function useFrameMessages(
  frame: RefObject<HTMLIFrameElement | null>,
  onMessage: (message: FrameMessage) => void
): void {
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = parseFrameMessage(event.data);
      if (message) onMessage(message);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [frame, onMessage]);
}

/** The page behind a mockup's frame, per theme: the document's own background (lib/mockups/document.ts). */
export const FRAME_BACKGROUND: Record<MockupTheme, string> = {
  light: '#fff',
  // Dark is only ever a mockup that follows the page, app theme and all.
  dark: 'var(--background, #0a0a0a)',
};

/**
 * The theme a mockup's frame is asked to draw in: the page's own, for a
 * mockup that follows it, and light for one designed for a white page.
 * Changes with the page's theme while the card is open.
 */
export function useMockupTheme(request: MockupRequest): MockupTheme {
  const dark = useMonacoDark();
  return dark && followsTheme(request) ? 'dark' : 'light';
}
