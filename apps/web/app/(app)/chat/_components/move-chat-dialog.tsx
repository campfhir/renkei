'use client';

/**
 * "Move to space": a chat into one of the person's chat spaces, or
 * back out to none. Opened from a chat row's ⋯ menu in the sidebar (which
 * hands in the spaces it already has) and from the open chat's own ⋯
 * menu (which lets the dialog load them). The rules are
 * move-chat-dialog.model.ts's; the server's are the move route's.
 */

import { useEffect, useReducer } from 'react';
import Modal from '@/components/modal';
import { chatClient } from '@/lib/chat/client';
import type { SpaceListItem } from '@/lib/chat/sidebar';
import {
  initialMoveChat,
  moveChatReducer,
  moveEmptyNote,
  moveTargets,
} from './move-chat-dialog.model';
import { menuItemClass } from '@renkei/ui';

export default function MoveChatDialog({
  chatId,
  currentSpaceId,
  spaces = null,
  onMoved,
  onClose,
}: {
  chatId: string;
  currentSpaceId: string | null;
  /** The chat spaces to offer; loaded when the dialog opens if not given. */
  spaces?: SpaceListItem[] | null;
  /** The space the chat is now in (its id and name), or null for none. */
  onMoved: (space: { id: string; name: string } | null) => void;
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(moveChatReducer, spaces, initialMoveChat);
  const loaded = state.spaces !== null;

  useEffect(() => {
    if (loaded) return;
    let live = true;
    void chatClient.listSpaces().then((result) => {
      if (!live) return;
      if (result.error || !result.data) {
        dispatch({ type: 'spacesFailed', error: result.error ?? 'Spaces could not load.' });
      } else {
        dispatch({ type: 'spacesLoaded', spaces: result.data.spaces });
      }
    });
    return () => {
      live = false;
    };
  }, [loaded]);

  const move = async (spaceId: string | null) => {
    if (state.moving !== undefined) return;
    dispatch({ type: 'moveStarted', spaceId });
    const result = await chatClient.moveChat(chatId, spaceId);
    if (result.error) {
      dispatch({ type: 'moveFailed', error: result.error });
      return;
    }
    dispatch({ type: 'moved' });
    const space = state.spaces?.find((option) => option.id === spaceId);
    onMoved(space ? { id: space.id, name: space.name } : null);
  };

  const note = moveEmptyNote(state);
  return (
    <Modal title="Move to space" onClose={onClose}>
      <div className="space-y-1">
        {moveTargets(state, currentSpaceId).map((target) => (
          <button
            key={target.spaceId ?? 'none'}
            type="button"
            disabled={target.disabled}
            aria-current={target.current ? 'true' : undefined}
            onClick={() => void move(target.spaceId)}
            className={`${menuItemClass()} flex w-full items-center gap-2 text-sm`}
          >
            <span className="min-w-0 flex-1 truncate">{target.label}</span>
            {target.current ? (
              <span className="shrink-0 text-xs text-gray-500">current</span>
            ) : null}
            {state.moving === target.spaceId ? (
              <span className="shrink-0 text-xs text-gray-500">Moving…</span>
            ) : null}
          </button>
        ))}
        {note ? <p className="px-3 text-sm text-gray-500">{note}</p> : null}
        {state.error ? <p className="px-3 text-sm text-red-600">{state.error}</p> : null}
      </div>
    </Modal>
  );
}
