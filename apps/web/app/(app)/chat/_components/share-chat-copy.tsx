'use client';

/**
 * "Send a copy" in a chat's Share dialog: the chat as Markdown through
 * the device's share sheet (Messages, Mail, AirDrop, Save to Files), with
 * or without its tool calls. Drawn only where the browser has a share
 * sheet. The fetch is here; the rules are share-chat-copy.model.ts's.
 */

import { useEffect, useReducer, useState } from 'react';
import { Switch, buttonClass } from '@renkei/ui';
import { clientLogger } from '@/lib/client-logger';
import { exportFilename } from '@/lib/chat/export-markdown';
import { exportHref } from './export-chat-dialog.model';
import {
  canSendCopy,
  initialShareCopy,
  shareCopyReducer,
  shareKind,
} from './share-chat-copy.model';

export default function ShareChatCopy({ chatId, title }: { chatId: string; title: string | null }) {
  const [state, dispatch] = useReducer(shareCopyReducer, initialShareCopy);
  const [offered] = useState(
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  );
  const { toolCalls } = state;
  useEffect(() => {
    if (!offered) return;
    let live = true;
    fetch(exportHref(chatId, { toolCalls }), { credentials: 'same-origin' })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then(
        (text) => {
          if (live) dispatch({ type: 'loaded', toolCalls, text });
        },
        () => {
          if (live) dispatch({ type: 'loadFailed', toolCalls });
        }
      );
    return () => {
      live = false;
    };
  }, [offered, chatId, toolCalls]);
  if (!offered) return null;

  const send = () => {
    if (state.text === null) return;
    const name = exportFilename(title);
    const file = new File([state.text], name, { type: 'text/markdown' });
    const files = { files: [file] };
    const canShareFile = typeof navigator.canShare === 'function' && navigator.canShare(files);
    // Called in the press itself: an await before it would cost the user gesture.
    navigator
      .share(shareKind(canShareFile) === 'file' ? files : { title: name, text: state.text })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        clientLogger.warn('chat-export', 'share sheet failed', error);
        dispatch({ type: 'shareFailed' });
      });
  };

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-gray-500">Send a copy</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-3">
          <Switch
            label="Include tool calls"
            checked={toolCalls}
            onChange={(on) => dispatch({ type: 'toolCallsSet', on })}
          />
          Include tool calls
        </label>
        <button
          type="button"
          disabled={!canSendCopy(state)}
          onClick={send}
          className={buttonClass('secondary')}
        >
          Share as Markdown
        </button>
      </div>
      {state.error ? (
        <p role="alert" className="mt-2 text-red-600 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}
