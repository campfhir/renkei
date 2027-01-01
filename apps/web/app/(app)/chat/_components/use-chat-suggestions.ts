'use client';

/**
 * The prompts a chat suggests after its last reply: the set the page came
 * with, else asked of the server when the chat comes to rest on a reply it
 * has none for. An answer that arrives after the chat has moved on is
 * dropped. What is asked and shown when is chat-suggestions.model.ts's.
 */

import { useEffect, useReducer } from 'react';
import { chatClient } from '@/lib/chat/client';
import {
  askAfter,
  chatSuggestionsReducer,
  initChatSuggestions,
  shownSuggestions,
  type ChatStanding,
} from './chat-suggestions.model';

export function useChatSuggestions(
  input: ChatStanding & {
    chatId: string;
    /** The set the page came with for its last message; null when none was kept. */
    kept: readonly string[] | null;
  }
): readonly string[] {
  const { chatId } = input;
  const [state, dispatch] = useReducer(chatSuggestionsReducer, input, initChatSuggestions);
  const after = askAfter(state, input);
  useEffect(() => {
    if (!after) return;
    let current = true;
    void chatClient.getSuggestions(chatId).then((result) => {
      if (current && result.data) {
        dispatch({ type: 'answered', after, prompts: result.data.prompts });
      }
    });
    return () => {
      current = false;
    };
  }, [chatId, after]);
  return shownSuggestions(state, input);
}
