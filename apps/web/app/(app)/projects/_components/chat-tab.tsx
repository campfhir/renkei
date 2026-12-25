'use client';

/**
 * A project's Chat tab: the person's own conversations with the
 * project's assistant. The chat box, about this project, is docked under
 * it by the project's screen.
 */

import { useEffect, useReducer } from 'react';
import Link from 'next/link';
import { Card } from '@renkei/ui';
import { getJson } from '@/lib/fetch-json';
import { shortDay } from '@/lib/projects/plan';
import { chatsReducer, chatTitle, initChats, type ProjectChat } from './chat-tab.model';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';

export default function ChatTab({ state: screen, today }: TabProps) {
  const { project } = screen;
  const [state, dispatch] = useReducer(chatsReducer, undefined, initChats);

  useEffect(() => {
    void getJson<{ chats: ProjectChat[] }>(`/api/projects/${project.id}/chats`).then((result) => {
      if (result.data) dispatch({ type: 'loaded', chats: result.data.chats });
    });
  }, [project.id]);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Card padding="lg" title="Your chats" role="region" aria-label="Your chats">
        {state.chats === null ? (
          <p className={MUTED}>Loading…</p>
        ) : state.chats.length === 0 ? (
          <p className={MUTED}>None yet.</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {state.chats.map((chat) => (
              <li key={chat.id} className="flex items-baseline gap-3 py-2 text-sm">
                <Link
                  href={`/chat/${chat.id}`}
                  className="min-w-0 flex-1 truncate font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  {chatTitle(chat)}
                </Link>
                <span className="shrink-0 text-xs text-gray-500">
                  {shortDay(chat.updatedAt.slice(0, 10), today)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
