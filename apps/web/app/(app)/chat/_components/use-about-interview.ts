'use client';

/**
 * The About you conversation as the sheet drives it (about-sheet.tsx):
 * the person's chat of that kind found or made, its thread read, a new
 * round opened when there is none to pick up, and the reply followed on
 * the turn's stream. What each of those decides is
 * about-interview.model.ts; this only makes the calls.
 */

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { isRecord, isString } from '@renkei/guards';
import { chatClient } from '@/lib/chat/client';
import type { ChatStreamEvent } from '@/lib/chat/stream-events';
import type { ChatMessageView, ChatView } from '@/lib/chat/views';
import {
  INTERVIEW_START,
  canAnswer,
  interviewReducer,
  opensRound,
  refusalWords,
  type InterviewState,
  type InterviewTurn,
} from './about-interview.model';

const PATH = '/api/preferences/context/interview';

interface Opened {
  chatId: string;
  chat: ChatView;
  messages: ChatMessageView[];
}

/** The person's about chat and its thread; null when either could not be read. */
async function openInterview(): Promise<Opened | null> {
  const response = await fetch(PATH, { method: 'POST' }).catch(() => null);
  const body: unknown = response?.ok ? await response.json().catch(() => null) : null;
  const chatId = isRecord(body) && isString(body.chatId) ? body.chatId : null;
  if (!chatId) return null;
  const view = await chatClient.getChat(chatId);
  return view.data ? { chatId, chat: view.data.chat, messages: view.data.messages } : null;
}

function turnOf(value: unknown): InterviewTurn | null {
  if (!isRecord(value)) return null;
  const { turnId, userMessageId, userMessageSeq } = value;
  return isString(turnId) && isString(userMessageId) && typeof userMessageSeq === 'number'
    ? { turnId, userMessageId, userMessageSeq }
    : null;
}

function eventOf(data: string): ChatStreamEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    // The server builds these from the same union; the reducer drops what it does not know.
    return isRecord(parsed) && isString(parsed.type) ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}

export function useAboutInterview(): {
  state: InterviewState;
  typed: (text: string) => void;
  /** Send words — typed, or a form's answers — as the person's next message. */
  send: (text: string) => Promise<boolean>;
} {
  const [state, dispatch] = useReducer(interviewReducer, INTERVIEW_START);

  // Read once, however many times the effect runs (React mounts twice on a dev server).
  const opening = useRef<Promise<Opened | null> | null>(null);
  useEffect(() => {
    let current = true;
    opening.current ??= openInterview();
    void opening.current.then((opened) => {
      if (!current) return;
      if (!opened) dispatch({ type: 'openFailed' });
      else {
        dispatch({
          type: 'opened',
          chatId: opened.chatId,
          messages: opened.messages,
          activeTurn: opened.chat.activeTurn ?? null,
          artifacts: opened.chat.artifacts ?? [],
        });
      }
    });
    return () => {
      current = false;
    };
  }, []);

  // No round to pick up: the opening line is said for the person, once.
  const begins = opensRound(state);
  const begun = useRef(false);
  useEffect(() => {
    if (!begins || begun.current) return;
    begun.current = true;
    dispatch({ type: 'asked' });
    void (async () => {
      const response = await fetch(PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          begin: true,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      }).catch(() => null);
      const body: unknown = response ? await response.json().catch(() => null) : null;
      const turn = response?.ok && isRecord(body) ? turnOf(body.turn) : null;
      if (turn && isRecord(body) && isString(body.text)) {
        dispatch({
          type: 'begun',
          turn,
          text: body.text,
          kind: 'note',
          at: new Date().toISOString(),
        });
      } else {
        dispatch({
          type: 'refused',
          problem: refusalWords(isRecord(body) && isString(body.error) ? body.error : null),
        });
      }
    })();
  }, [begins]);

  // One EventSource per running turn.
  const { chatId, activeTurnId } = state;
  useEffect(() => {
    if (!chatId || !activeTurnId) return;
    const source = new EventSource(chatClient.streamUrl(chatId, activeTurnId));
    source.addEventListener('turn', (message: MessageEvent<string>) => {
      const event = eventOf(message.data);
      if (!event) return;
      dispatch({ type: 'event', event });
      if (event.type === 'turn_end') source.close();
    });
    return () => source.close();
  }, [chatId, activeTurnId]);

  const answerable = canAnswer(state);
  const send = useCallback(
    async (text: string): Promise<boolean> => {
      if (!chatId || !answerable || !text.trim()) return false;
      dispatch({ type: 'asked' });
      const started = await chatClient.sendTurn(chatId, { text, attachmentIds: [] });
      const turn = turnOf(started.data);
      if (!turn) {
        dispatch({ type: 'refused', problem: refusalWords(started.error) });
        return false;
      }
      dispatch({ type: 'begun', turn, text, kind: 'prompt', at: new Date().toISOString() });
      return true;
    },
    [chatId, answerable]
  );

  const typed = useCallback((text: string) => dispatch({ type: 'typed', text }), []);
  return { state, typed, send };
}
