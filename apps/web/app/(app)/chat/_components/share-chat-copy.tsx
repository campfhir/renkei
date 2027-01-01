'use client';

/**
 * "Send a copy" in a chat's Share dialog: the chat as Markdown, with or
 * without its tool calls. Copy puts it on the clipboard, Download saves
 * the file (a DownloadLink, so the iOS home-screen app opens its share
 * sheet), and where the browser has a share sheet Share hands the file
 * to it (Messages, Mail, AirDrop, Save to Files). The fetch is here; the
 * rules are share-chat-copy.model.ts's.
 */

import { useEffect, useReducer, useState } from 'react';
import { Switch, buttonClass } from '@renkei/ui';
import DownloadLink from '@/components/download-link';
import { clientLogger } from '@/lib/client-logger';
import { exportFilename } from '@/lib/chat/export-markdown';
import {
  canSendCopy,
  exportHref,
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
    let live = true;
    fetch(exportHref(chatId, toolCalls), { credentials: 'same-origin' })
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
  }, [chatId, toolCalls]);

  const copy = () => {
    if (state.text === null) return;
    if (!navigator.clipboard) {
      dispatch({ type: 'copyFailed' });
      return;
    }
    navigator.clipboard.writeText(state.text).then(
      () => dispatch({ type: 'copied' }),
      () => dispatch({ type: 'copyFailed' })
    );
  };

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
      <label className="flex items-center gap-3">
        <Switch
          label="Include tool calls"
          checked={toolCalls}
          onChange={(on) => dispatch({ type: 'toolCallsSet', on })}
        />
        Include tool calls
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!canSendCopy(state)}
          onClick={copy}
          className={buttonClass('secondary')}
        >
          {state.copied ? 'Copied' : 'Copy'}
        </button>
        <DownloadLink
          href={exportHref(chatId, toolCalls)}
          filename={exportFilename(title)}
          className={`${buttonClass('secondary')} data-[pending]:opacity-60`}
        >
          Download
        </DownloadLink>
        {offered ? (
          <button
            type="button"
            disabled={!canSendCopy(state)}
            onClick={send}
            className={buttonClass('secondary')}
          >
            Share as Markdown
          </button>
        ) : null}
      </div>
      {state.error ? (
        <p role="alert" className="mt-2 text-red-600 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </div>
  );
}
