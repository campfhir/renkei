'use client';

/**
 * What the chat page read about its bots as it loaded (loadChatAsks),
 * handed to every bot's card in the thread without passing through the
 * thread's own props: a card finds its call's ask here and paints it at
 * once. Outside a chat page — or for a call made after the page loaded —
 * there is nothing here, and the card asks the server itself.
 */

import { createContext, useContext, type ReactNode } from 'react';
import { NO_ASKS_FROM_PAGE, type ChatAsksFromPage } from '@/lib/chat/agent-ask-view';

const AgentAsksContext = createContext<ChatAsksFromPage>(NO_ASKS_FROM_PAGE);

export function AgentAsksProvider({
  value,
  children,
}: {
  value: ChatAsksFromPage;
  children: ReactNode;
}) {
  return <AgentAsksContext.Provider value={value}>{children}</AgentAsksContext.Provider>;
}

export function useAgentAsksFromPage(): ChatAsksFromPage {
  return useContext(AgentAsksContext);
}
