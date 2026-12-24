'use client';

/**
 * A project's Ask tab: a question for the project's assistant, which
 * answers from the plan, the charter and the project's files, and the
 * conversations already had with it. What is asked, and who reads it
 * afterwards, is ask-tab.model.ts's.
 */

import { useEffect, useReducer } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Card, Notice, Switch, Textarea } from '@renkei/ui';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { shortDay } from '@/lib/projects/plan';
import {
  askCalls,
  askLists,
  askReducer,
  canAsk,
  chatTitle,
  initAsk,
  keptLine,
  type AskChat,
} from './ask-tab.model';
import type { TabProps } from './project-screen';

const MUTED = 'text-sm text-gray-600 dark:text-gray-400';

export default function AskTab({ state: screen, today }: TabProps) {
  const { project, me } = screen;
  const router = useRouter();
  const [state, dispatch] = useReducer(askReducer, undefined, initAsk);
  const isManager = project.myRole === 'manager';

  useEffect(() => {
    void getJson<{ chats: AskChat[] }>(`/api/projects/${project.id}/chats`).then((result) => {
      if (result.data) dispatch({ type: 'loaded', chats: result.data.chats });
    });
  }, [project.id]);

  const ask = async () => {
    const calls = askCalls(state, project.id);
    if (!calls) return;
    dispatch({ type: 'sent' });
    const chat = await sendJsonFull<{ chatId: string }>('/api/chat/chats', 'POST', calls.chat);
    if (!chat.data?.chatId) {
      dispatch({ type: 'failed', error: chat.error ?? 'The conversation could not be started.' });
      return;
    }
    const turn = await sendJsonFull(
      `/api/chat/chats/${chat.data.chatId}/turns`,
      'POST',
      calls.turn
    );
    if (turn.error) {
      dispatch({ type: 'failed', error: turn.error });
      return;
    }
    router.push(`/chat/${chat.data.chatId}`);
  };

  const nameOf = (subject: string) =>
    project.members.find((member) => member.subject === subject)?.name ?? 'Someone who has left';
  const lists = askLists(state, me);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card
        padding="lg"
        title="Ask about this project"
        className={project.closed ? 'hidden' : undefined}
      >
        <p className={MUTED}>
          The assistant answers from the plan, the charter and the project’s files.
          {project.myRole === 'stakeholder'
            ? ' It does what you can do on the project, no more: when you want something done, it can send a request for you.'
            : ''}
        </p>
        <Textarea
          aria-label="Your question"
          className="mt-3"
          rows={3}
          value={state.question}
          placeholder="When will the design be done? What is still open? Who decides on scope?"
          onChange={(event) => dispatch({ type: 'typed', question: event.target.value })}
        />
        {state.error ? (
          <Notice tone="error" className="mt-3">
            {state.error}
          </Notice>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button onClick={() => void ask()} disabled={!canAsk(state)}>
            {state.sending ? 'Asking…' : 'Ask'}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              label="Quick question"
              checked={state.quick}
              onChange={(quick) => dispatch({ type: 'quickSet', quick })}
            />
            Quick question
          </label>
          <span className="text-xs text-gray-500">{keptLine(state, isManager)}</span>
        </div>
      </Card>

      <div className="space-y-4">
        <Chats
          title="Your conversations"
          empty="Nothing asked yet."
          chats={state.chats === null ? null : lists.mine}
          line={(chat) => shortDay(chat.updatedAt.slice(0, 10), today)}
        />
        {isManager ? (
          <Chats
            title="Asked by others"
            empty="Nobody else has asked yet. Quick questions are not shown."
            chats={state.chats === null ? null : lists.theirs}
            line={(chat) =>
              `${nameOf(chat.ownerSubject)} · ${shortDay(chat.updatedAt.slice(0, 10), today)}`
            }
          />
        ) : null}
      </div>
    </div>
  );
}

function Chats({
  title,
  empty,
  chats,
  line,
}: {
  title: string;
  empty: string;
  chats: AskChat[] | null;
  line: (chat: AskChat) => string;
}) {
  return (
    <Card padding="lg" title={title} role="region" aria-label={title}>
      {chats === null ? (
        <p className={MUTED}>Loading…</p>
      ) : chats.length === 0 ? (
        <p className={MUTED}>{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {chats.map((chat) => (
            <li key={chat.id} className="py-2 text-sm">
              <Link
                href={`/chat/${chat.id}`}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {chatTitle(chat)}
              </Link>
              <p className="text-xs text-gray-500">
                {line(chat)}
                {chat.temporary ? ' · not kept' : ''}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
