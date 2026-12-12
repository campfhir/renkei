'use client';

/**
 * The bots in a chat (chat-members.model.ts): their faces in the chat's
 * header, and the "In this chat" dialog behind them — who is in the
 * chat, a way to take one out, and the person's other bots to add. The
 * list is read again whenever a reply ends, since a reply can bring a bot
 * in (the person addressed one, or said yes when the chat offered one).
 */

import Link from 'next/link';
import { useCallback, useEffect, useReducer, type ReactNode } from 'react';
import { Icon, ICONS } from '@/components/icons';
import BotFace from '@/components/bot-face';
import Modal from '@/components/modal';
import { chatClient } from '@/lib/chat/client';
import type { ChatMember } from '@/lib/chat/agent-ask-view';
import { Button, Input, Notice } from '@renkei/ui';
import {
  addEmptyLine,
  addOptions,
  chatMembersReducer,
  facesOf,
  initialChatMembers,
  membersLabel,
} from './chat-members.model';

export function useChatMembers({
  chatId,
  projectId,
  enabled,
  canEdit,
  running,
}: {
  chatId: string;
  projectId: string | null;
  /** Off in a code project's chat, which has no bots. */
  enabled: boolean;
  /** Only the chat's owner changes who is in it; others see the faces. */
  canEdit: boolean;
  /** A reply is on its way: the list is read again when it ends. */
  running: boolean;
}): { members: ChatMember[] | null; control: ReactNode } {
  const [state, dispatch] = useReducer(chatMembersReducer, initialChatMembers);

  useEffect(() => {
    if (!enabled || running) return;
    let live = true;
    void chatClient.chatMembers(chatId).then((result) => {
      if (live && result.data) dispatch({ type: 'loaded', members: result.data.members });
    });
    return () => {
      live = false;
    };
  }, [enabled, running, chatId]);

  useEffect(() => {
    if (!state.open) return;
    let live = true;
    void chatClient.askableAgents(projectId, chatId).then((result) => {
      if (live) dispatch({ type: 'askableLoaded', agents: result.data?.agents ?? [] });
    });
    return () => {
      live = false;
    };
  }, [state.open, projectId, chatId]);

  const change = useCallback(
    async (agentId: string, add: boolean) => {
      dispatch({ type: 'started', agentId });
      const result = add
        ? await chatClient.addChatMember(chatId, agentId)
        : await chatClient.removeChatMember(chatId, agentId);
      if (result.data) dispatch({ type: 'changed', members: result.data.members });
      else dispatch({ type: 'refused', message: result.error ?? 'That did not go through.' });
    },
    [chatId]
  );

  if (!enabled) return { members: null, control: null };

  const faces = facesOf(state.members);
  const label = membersLabel(state.members);
  const options = addOptions(state);
  const empty = addEmptyLine(state);
  const members = state.members ?? [];
  // Someone who cannot change the chat has nothing to open while it has no bots.
  const control =
    !canEdit && members.length === 0 ? null : (
      <>
        <button
          type="button"
          data-chat-members
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          onClick={() => dispatch({ type: 'opened' })}
          className="flex shrink-0 items-center gap-1 rounded-full py-0.5 pl-0.5 pr-1.5 text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          <span className="flex -space-x-1.5">
            {faces.shown.map((member) => (
              <BotFace
                key={member.agentId}
                id={member.agentId}
                name={member.name}
                size="sm"
                className="ring-2 ring-white dark:ring-gray-950"
              />
            ))}
          </span>
          {faces.more > 0 ? <span>+{faces.more}</span> : null}
          {canEdit ? (
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-gray-300 text-gray-500 dark:border-gray-700">
              <Icon path={ICONS.plus} className="h-3.5 w-3.5" />
            </span>
          ) : null}
        </button>
        {state.open ? (
          <Modal title="In this chat" onClose={() => dispatch({ type: 'closed' })}>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              Bots in this chat can be handed work without asking you each time. Each one works with
              its own tools and still checks with its owner before it changes anything.
            </p>
            {state.error ? (
              <Notice tone="error" className="mt-3">
                {state.error}
              </Notice>
            ) : null}
            {members.length === 0 ? (
              <p className="mt-4 text-sm text-gray-500">No bots in this chat yet.</p>
            ) : (
              <ul aria-label="Bots in this chat" className="mt-3 space-y-1">
                {members.map((member) => (
                  <li key={member.agentId} className="flex items-center gap-2.5 py-1">
                    <BotFace id={member.agentId} name={member.name} />
                    <span className="min-w-0 flex-1">
                      <Link
                        href={`/agents/${member.agentId}`}
                        className="block truncate text-sm font-medium hover:underline"
                      >
                        {member.name}
                      </Link>
                      <span className="block truncate text-xs text-gray-500">
                        {[
                          member.ownerName === 'You' ? null : `${member.ownerName}’s bot`,
                          member.canAsk ? null : 'You cannot ask it right now',
                          member.description,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {canEdit ? (
                      <Button
                        variant="quiet"
                        size="sm"
                        disabled={state.busy !== null}
                        aria-label={`Remove ${member.name} from this chat`}
                        onClick={() => void change(member.agentId, false)}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canEdit ? (
              <>
                <h3 className="mt-5 text-sm font-semibold">Add to this chat</h3>
                <Input
                  type="search"
                  value={state.query}
                  onChange={(event) =>
                    dispatch({ type: 'queryChanged', query: event.target.value })
                  }
                  placeholder="Find a bot by name or what it does"
                  aria-label="Find a bot to add"
                  className="mt-2 w-full"
                />
                {empty ? (
                  <p className="mt-3 text-sm text-gray-500">
                    {empty}{' '}
                    {state.askable?.length === 0 ? (
                      <Link
                        href="/agents/new"
                        className="text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Make a bot
                      </Link>
                    ) : null}
                  </p>
                ) : (
                  <ul
                    aria-label="Bots you can add"
                    className="mt-2 max-h-64 space-y-1 overflow-y-auto"
                  >
                    {options.map((agent) => (
                      <li key={agent.id} className="flex items-center gap-2.5 py-1">
                        <BotFace id={agent.id} name={agent.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{agent.name}</span>
                          <span className="block truncate text-xs text-gray-500">
                            {[
                              agent.ownerName ? `${agent.ownerName}’s bot` : null,
                              agent.description,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={state.busy !== null}
                          aria-label={`Add ${agent.name} to this chat`}
                          onClick={() => void change(agent.id, true)}
                        >
                          Add
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </Modal>
        ) : null}
      </>
    );
  return { members: state.members, control };
}
