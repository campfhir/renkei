'use client';

/**
 * why: the card and the fullscreen viewer frame the same document and need
 * the same things from it, so one hook listens (lib/mockups/document.ts's
 * HOST_SCRIPT is the other end).
 *
 * vendor: a frame swallows zoom and Escape while the mockup has the keyboard
 * or the trackpad, so the document sends them on.
 *
 * security: every message is checked against `event.source`, so only the
 * frame this component holds can speak to it. The frame has an opaque origin,
 * so its origin is no help.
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
  /** security: `text` has been through offeredQuestion, so it is safe to show. */
  | { type: 'ask'; text: string }
  /**
   * security: `text` has been through cardErrorText, so it is safe to tell
   * the model.
   */
  | { type: 'error'; text: string };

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

/**
 * invariant: the same as the document's own background, per theme
 * (lib/mockups/document.ts).
 */
export const FRAME_BACKGROUND: Record<MockupTheme, string> = { light: '#fff', dark: '#0a0a0a' };

export function useMockupTheme(request: MockupRequest): MockupTheme {
  const dark = useMonacoDark();
  return dark && followsTheme(request) ? 'dark' : 'light';
}
