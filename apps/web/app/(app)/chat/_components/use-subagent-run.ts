'use client';

/**
 * One sub-agent's run, read and followed: asked for again every few
 * seconds while it works, for its modal (subagent-modal.tsx) and for its
 * card in the thread while that is open (message-list.tsx). What each
 * answer leaves on screen is subagent-modal.model.ts's.
 */

import { useEffect, useReducer, useRef } from 'react';
import { chatClient } from '@/lib/chat/client';
import {
  canStop,
  initialSubagentModal,
  keepsAsking,
  subagentModalReducer,
  type SubagentModalState,
} from './subagent-modal.model';

const POLL_MS = 3_000;

export function useSubagentRun({
  chatId,
  toolUseId,
  notStarted = false,
  isOwner = false,
  enabled = true,
}: {
  chatId: string;
  toolUseId: string;
  /** The delegating call is still waiting its turn: no record means "not started". */
  notStarted?: boolean;
  isOwner?: boolean;
  /** Off, nothing is asked. */
  enabled?: boolean;
}): { state: SubagentModalState; stop: () => Promise<void> } {
  const [state, dispatch] = useReducer(subagentModalReducer, initialSubagentModal);
  const notStartedRef = useRef(notStarted);
  notStartedRef.current = notStarted;
  const asking = enabled && keepsAsking(state);
  // Which read this is: the first, then one more each time a poll comes due.
  const [tick, nextTick] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void chatClient.getSubagentRun(chatId, toolUseId).then((result) => {
      if (cancelled) return;
      if (result.data) dispatch({ type: 'loaded', run: result.data.run });
      else {
        dispatch({
          type: 'loadFailed',
          message: result.error,
          notStarted: notStartedRef.current,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [chatId, toolUseId, enabled, tick]);

  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(nextTick, POLL_MS);
    return () => clearTimeout(timer);
    // Re-armed by each read it starts, for as long as there is something to follow.
  }, [asking, tick]);

  const stop = async () => {
    if (!canStop(state, isOwner)) return;
    dispatch({ type: 'stopPressed' });
    const result = await chatClient.stopSubagentRun(chatId, toolUseId);
    if (result.error) dispatch({ type: 'stopRefused', message: result.error });
    else {
      dispatch({ type: 'stopAsked' });
      nextTick();
    }
  };

  return { state, stop };
}
