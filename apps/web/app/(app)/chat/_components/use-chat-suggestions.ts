'use client';

/**
 * The prompts a chat suggests after its last reply, asked of the server each time
 * the chat comes to rest on a reply: when it is opened, and when a turn
 * ends. While a reply runs there are none, and an answer that arrives
 * after the chat has moved on is dropped. A chat nothing has been said in
 * is not asked about.
 */

import { useEffect, useState } from 'react';
import { chatClient } from '@/lib/chat/client';

const NONE: readonly string[] = [];

export function useChatSuggestions(input: {
  chatId: string;
  /** The viewer composes here and the chat has something to go on. */
  enabled: boolean;
  running: boolean;
  /** The last message's id: a new one means the chat has moved on. */
  lastMessageId: string | null;
}): readonly string[] {
  const { chatId, enabled, running, lastMessageId } = input;
  const [suggested, setSuggested] = useState<{ after: string; prompts: string[] } | null>(null);
  useEffect(() => {
    if (!enabled || running || !lastMessageId) return;
    let current = true;
    void chatClient.getSuggestions(chatId).then((result) => {
      if (current && result.data)
        setSuggested({ after: lastMessageId, prompts: result.data.prompts });
    });
    return () => {
      current = false;
    };
  }, [chatId, enabled, running, lastMessageId]);
  if (!enabled || running || !suggested || suggested.after !== lastMessageId) return NONE;
  return suggested.prompts;
}
