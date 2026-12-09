'use client';

/**
 * A project page's Chats tab: the chats inside the project, each with the
 * mark the app menu gives its kind. A code project's list says where its
 * chats work, shows the recent ones first with their pull requests and
 * token spend, and carries the latest chat's issue cards under it.
 */

import { useState } from 'react';
import Link from 'next/link';
import LocalTime from '@/components/local-time';
import { Icon, ICONS } from '@/components/icons';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import { formatTokens } from '@/lib/format-tokens';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import type { ProjectView as ProjectViewData } from '@/lib/chat/project-view';
import ChatPrBadge from '../../code/_components/chat-pr-badge';
import IssueCards from '../../code/_components/issue-cards';

/** Chats a row bothers asking for a PR badge — the rest just don't show one. */
const PR_BADGE_ROW_LIMIT = 10;
/** Chats a code project lists before "Show more" — the recent ones are the ones looked for. */
const CHATS_SHOWN = 8;

export interface ChatTokenUsage {
  inputTokens: number;
  outputTokens: number;
}
/** A code project's own token spend: its total and each chat's. */
export interface ProjectTokenUsage {
  total: ChatTokenUsage;
  byChat: Record<string, ChatTokenUsage>;
}

type Chat = ProjectViewData['chats'][number];

export default function ProjectChats({
  projectId,
  chats,
  variant,
  local,
  usage,
  className,
}: {
  projectId: string;
  chats: Chat[];
  variant: 'chat' | 'code';
  local: boolean;
  usage: ProjectTokenUsage | null;
  className: string;
}) {
  const [allChats, setAllChats] = useState(false);
  const chatsAnchor = useCoachAnchor('project-chats');
  const totalTokens = usage ? usage.total.inputTokens + usage.total.outputTokens : 0;

  const chatRow = (chat: Chat, showPrBadge = false) => {
    const chatSpend = usage?.byChat[chat.id];
    const tokens = chatSpend ? chatSpend.inputTokens + chatSpend.outputTokens : 0;
    return (
      <li key={chat.id}>
        <Link href={`/chat/${chat.id}`} className="flex items-center gap-2 py-2 hover:underline">
          <Icon
            path={local ? ICONS.computer : variant === 'code' ? ICONS.code : ICONS.pages}
            className="h-4 w-4 shrink-0 text-gray-400"
          />
          <span className="min-w-0 flex-1 truncate">{chat.title ?? 'New chat'}</span>
          {local ? (
            // What the Renkei CLI takes to pick this chat up again (resume-code.ts).
            <code
              title="Resume code: give it to the Renkei CLI to carry this chat on"
              className="shrink-0 text-xs text-gray-500 dark:text-gray-400"
              data-testid="chat-resume-code"
            >
              {resumeCodeOf(chat.id)}
            </code>
          ) : null}
          {showPrBadge ? <ChatPrBadge chatId={chat.id} /> : null}
          {tokens > 0 ? (
            <span
              className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-400"
              title={`${chatSpend!.inputTokens.toLocaleString('en-US')} in · ${chatSpend!.outputTokens.toLocaleString('en-US')} out`}
            >
              {formatTokens(tokens)} tokens
            </span>
          ) : null}
          <span className="text-xs text-gray-500">
            {chat.ownerName ? `${chat.ownerName} · ` : ''}
            <LocalTime at={chat.updatedAt} format="date" />
          </span>
        </Link>
      </li>
    );
  };

  // A code project: every chat works in a worktree of its own, newest
  // first. A chat project: every chat, as it always was.
  const latestChat = variant === 'code' ? (chats[0] ?? null) : null;
  return (
    <section className={className} {...chatsAnchor}>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-sm font-semibold">Chats in this project</h2>
        {totalTokens > 0 ? (
          <span
            className="ml-auto text-xs text-gray-500"
            title={`${usage!.total.inputTokens.toLocaleString('en-US')} in · ${usage!.total.outputTokens.toLocaleString('en-US')} out, across every chat`}
          >
            {formatTokens(totalTokens)} tokens total
          </span>
        ) : null}
      </div>
      {variant === 'code' ? (
        <>
          <p className="mb-2 text-xs text-gray-500">
            {local
              ? 'Each chat works in the project’s folder on your machine, while the Renkei CLI is connected there. What was asked and answered is kept here.'
              : 'Each chat works in a worktree of its own, on its own branch, so any number can run at once without stepping on each other.'}
          </p>
          {chats.length === 0 ? (
            <p className="text-sm text-gray-500" data-testid="project-chats-empty">
              {local
                ? 'No chats yet. Start one here, or from the Renkei CLI in the project’s folder.'
                : 'No chats yet. Start a new chat to work in the repository.'}
            </p>
          ) : (
            <ul
              className="divide-y divide-gray-200 text-sm dark:divide-gray-800"
              data-testid="project-code-chats"
            >
              {(allChats ? chats : chats.slice(0, CHATS_SHOWN)).map((chat, index) =>
                chatRow(chat, !local && index < PR_BADGE_ROW_LIMIT)
              )}
            </ul>
          )}
          {chats.length > CHATS_SHOWN ? (
            <button
              type="button"
              onClick={() => setAllChats((value) => !value)}
              className="mt-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {allChats ? 'Show fewer' : `Show ${chats.length - CHATS_SHOWN} more`}
            </button>
          ) : null}
          {latestChat && !local ? (
            <div className="mt-2">
              <IssueCards projectId={projectId} chatId={latestChat.id} />
            </div>
          ) : null}
        </>
      ) : chats.length === 0 ? (
        <p className="text-sm text-gray-500">No chats yet. New chat starts one.</p>
      ) : (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
          {chats.map((chat) => chatRow(chat))}
        </ul>
      )}
    </section>
  );
}
