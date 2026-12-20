'use client';

/**
 * A space page's Chats tab: the chats inside the space, each with the
 * mark the app menu gives its kind, open or — picked in its filter —
 * archived. A code space's list says where its
 * chats work, shows the recent ones first with their pull requests and
 * token spend (the total over the chats the filter lists), and carries the latest chat's issue cards under it. The
 * person's own chats are renamed from their row (space-chats.model.ts), so
 * the chats a folder's Renkei CLI started can be told apart.
 */

import { useEffect, useReducer } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IconButton, fieldClass } from '@renkei/ui';
import LocalTime from '@/components/local-time';
import Modal from '@/components/modal';
import { Icon, ICONS } from '@/components/icons';
import { chatClient } from '@/lib/chat/client';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import { formatTokens } from '@/lib/format-tokens';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import type { SpaceView as SpaceViewData } from '@/lib/chat/space-view';
import ChatPrBadge from '../../code/_components/chat-pr-badge';
import IssueCards from '../../code/_components/issue-cards';
import { DialogFooter } from './chat-nav';
import {
  canRename,
  initSpaceChats,
  renameRequest,
  shownChats,
  spaceChatsReducer,
  spendOf,
  titleOf,
} from './space-chats.model';

/** Chats a row bothers asking for a PR badge — the rest just don't show one. */
const PR_BADGE_ROW_LIMIT = 10;
/** Chats a code space lists before "Show more" — the recent ones are the ones looked for. */
const CHATS_SHOWN = 8;

export interface ChatTokenUsage {
  inputTokens: number;
  outputTokens: number;
}
/** A code space's own token spend: its total and each chat's. */
export interface SpaceTokenUsage {
  total: ChatTokenUsage;
  byChat: Record<string, ChatTokenUsage>;
}

type Chat = SpaceViewData['chats'][number];

export default function SpaceChats({
  spaceId,
  chats,
  archivedChats,
  variant,
  local,
  usage,
  className,
}: {
  spaceId: string;
  chats: Chat[];
  archivedChats: Chat[];
  variant: 'chat' | 'code';
  local: boolean;
  usage: SpaceTokenUsage | null;
  className: string;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(spaceChatsReducer, undefined, initSpaceChats);
  const allChats = state.showAll;
  const renaming = state.renaming;
  const archived = state.shown === 'archived';
  const listed = shownChats(state, { open: chats, archived: archivedChats });
  const renamingChat = renaming ? listed.find((chat) => chat.id === renaming.chatId) : undefined;
  // A name saved here shows until the page's own list says it too.
  useEffect(
    () => dispatch({ type: 'listed', chats: [...chats, ...archivedChats] }),
    [chats, archivedChats]
  );
  const chatsAnchor = useCoachAnchor('space-chats');
  const spend = spendOf(listed, usage?.byChat ?? null);
  const totalTokens = spend.inputTokens + spend.outputTokens;

  const rename = async (chat: Chat) => {
    const request = renameRequest(state, chat);
    if (request.kind === 'ignore') return;
    if (request.kind === 'close') {
      dispatch({ type: 'rename-cancel' });
      return;
    }
    dispatch({ type: 'rename-sent' });
    const result = await chatClient.updateChat(chat.id, { title: request.title });
    if (result.error) {
      dispatch({ type: 'rename-failed', error: result.error });
      return;
    }
    dispatch({ type: 'rename-saved', chatId: chat.id, title: request.title });
    router.refresh();
  };

  const chatRow = (chat: Chat, showPrBadge = false) => {
    const chatSpend = usage?.byChat[chat.id];
    const tokens = chatSpend ? chatSpend.inputTokens + chatSpend.outputTokens : 0;
    return (
      <li key={chat.id} className="flex items-center gap-1">
        <Link
          href={`/chat/${chat.id}`}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 hover:underline"
        >
          <Icon
            path={local ? ICONS.computer : variant === 'code' ? ICONS.code : ICONS.planet}
            className="h-4 w-4 shrink-0 text-gray-400"
          />
          <span className="min-w-0 flex-1 truncate" data-testid="space-chat-title">
            {titleOf(state, chat) ?? 'New chat'}
          </span>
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
              className="shrink-0 rounded-sm bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-400"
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
        {canRename(chat) ? (
          <IconButton
            label="Rename chat"
            size="sm"
            onClick={() => dispatch({ type: 'rename-open', chat })}
          >
            <Icon path={ICONS.pencil} className="h-3.5 w-3.5" />
          </IconButton>
        ) : null}
      </li>
    );
  };

  // A code space: every chat works in a worktree of its own, newest
  // first. A chat space: every chat, as it always was.
  const latestChat = variant === 'code' && !archived ? (chats[0] ?? null) : null;
  return (
    <section className={className} {...chatsAnchor}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">Chats in this space</h2>
        <select
          aria-label="Show chats"
          value={state.shown}
          onChange={(event) =>
            dispatch({
              type: 'show',
              shown: event.target.value === 'archived' ? 'archived' : 'open',
            })
          }
          className={fieldClass('xs', true)}
        >
          <option value="open">Open</option>
          <option value="archived">Archived</option>
        </select>
        {totalTokens > 0 ? (
          <span
            className="ml-auto text-xs text-gray-500"
            title={`${spend.inputTokens.toLocaleString('en-US')} in · ${spend.outputTokens.toLocaleString('en-US')} out, across these chats`}
            data-testid="space-chats-tokens"
          >
            {formatTokens(totalTokens)} tokens total
          </span>
        ) : null}
      </div>
      {variant === 'code' ? (
        <>
          <p className="mb-2 text-xs text-gray-500">
            {local
              ? 'Each chat works in the space’s folder on your machine, while the Renkei CLI is connected there. What was asked and answered is kept here.'
              : 'Each chat works in a worktree of its own, on its own branch, so any number can run at once without stepping on each other.'}
          </p>
          {listed.length === 0 ? (
            <p className="text-sm text-gray-500" data-testid="space-chats-empty">
              {archived
                ? 'No archived chats in this space.'
                : local
                  ? 'No chats yet. Start one here, or from the Renkei CLI in the space’s folder.'
                  : 'No chats yet. Start a new chat to work in the repository.'}
            </p>
          ) : (
            <ul
              className="divide-y divide-gray-200 text-sm dark:divide-gray-800"
              data-testid="space-code-chats"
            >
              {(allChats ? listed : listed.slice(0, CHATS_SHOWN)).map((chat, index) =>
                chatRow(chat, !local && index < PR_BADGE_ROW_LIMIT)
              )}
            </ul>
          )}
          {listed.length > CHATS_SHOWN ? (
            <button
              type="button"
              onClick={() => dispatch({ type: 'toggle-all' })}
              className="mt-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {allChats ? 'Show fewer' : `Show ${listed.length - CHATS_SHOWN} more`}
            </button>
          ) : null}
          {latestChat && !local ? (
            <div className="mt-2">
              <IssueCards spaceId={spaceId} chatId={latestChat.id} />
            </div>
          ) : null}
        </>
      ) : listed.length === 0 ? (
        <p className="text-sm text-gray-500">
          {archived ? 'No archived chats in this space.' : 'No chats yet. New chat starts one.'}
        </p>
      ) : (
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
          {listed.map((chat) => chatRow(chat))}
        </ul>
      )}
      {renaming && renamingChat ? (
        <Modal title="Rename chat" onClose={() => dispatch({ type: 'rename-cancel' })}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void rename(renamingChat);
            }}
            className="space-y-3"
          >
            <input
              autoFocus
              aria-label="Chat name"
              value={renaming.draft}
              onChange={(event) => dispatch({ type: 'rename-type', draft: event.target.value })}
              maxLength={200}
              className={fieldClass('sm')}
            />
            <DialogFooter
              busy={renaming.saving}
              error={renaming.error}
              label="Rename"
              onCancel={() => dispatch({ type: 'rename-cancel' })}
            />
          </form>
        </Modal>
      ) : null}
    </section>
  );
}
