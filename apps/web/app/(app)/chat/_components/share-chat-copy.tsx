'use client';

/**
 * "Send a copy" in a chat's Share dialog: the chat as Markdown. Copy puts
 * it on the clipboard, Download saves the file (a DownloadLink, so the
 * iOS home-screen app opens its share sheet), and where the browser has
 * a share sheet Share hands the file to it (Messages, Mail, AirDrop, Save
 * to Files). Each is a split button, as a reply's Copy is: the button
 * sends the chat without its tool calls, the chevron's menu with them.
 * The fetches are here; the rules are share-chat-copy.model.ts's.
 */

import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { buttonClass, menuClass, menuItemClass, useMenu } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import DownloadLink from '@/components/download-link';
import { clientLogger } from '@/lib/client-logger';
import { exportFilename } from '@/lib/chat/export-markdown';
import {
  WITH_TOOL_CALLS,
  exportHref,
  initialShareCopy,
  shareCopyReducer,
  shareKind,
  textToSend,
  type SendWay,
} from './share-chat-copy.model';

export default function ShareChatCopy({ chatId, title }: { chatId: string; title: string | null }) {
  const [state, dispatch] = useReducer(shareCopyReducer, initialShareCopy);
  const [hasShareSheet] = useState(
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  );
  const name = exportFilename(title);

  useEffect(() => {
    let live = true;
    for (const toolCalls of [false, true]) {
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
            if (live) dispatch({ type: 'loadFailed' });
          }
        );
    }
    return () => {
      live = false;
    };
  }, [chatId]);

  const copy = (toolCalls: boolean) => {
    const text = textToSend(state, toolCalls);
    if (text === null) return;
    if (!navigator.clipboard) {
      dispatch({ type: 'copyFailed' });
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => dispatch({ type: 'copied' }),
      () => dispatch({ type: 'copyFailed' })
    );
  };

  const share = (toolCalls: boolean) => {
    const text = textToSend(state, toolCalls);
    if (text === null) return;
    const files = { files: [new File([text], name, { type: 'text/markdown' })] };
    const canShareFile = typeof navigator.canShare === 'function' && navigator.canShare(files);
    // Called in the press itself: an await before it would cost the user gesture.
    navigator
      .share(shareKind(canShareFile) === 'file' ? files : { title: name, text })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        clientLogger.warn('chat-export', 'share sheet failed', error);
        dispatch({ type: 'shareFailed' });
      });
  };

  const closeMenu = useCallback(() => dispatch({ type: 'menuClosed' }), []);
  const split = (way: SendWay) => ({
    label: WITH_TOOL_CALLS[way],
    open: state.menu === way,
    onToggle: () => dispatch({ type: 'menuToggled', way }),
    onClose: closeMenu,
  });
  const downloadLink = (toolCalls: boolean, className: string, children: ReactNode) => (
    <DownloadLink
      href={exportHref(chatId, toolCalls)}
      filename={name}
      role={toolCalls ? 'menuitem' : undefined}
      onClick={closeMenu}
      className={`${className} data-[pending]:opacity-60`}
    >
      {children}
    </DownloadLink>
  );

  return (
    <div>
      <p className="mb-1 text-xs font-medium text-gray-500">Send a copy</p>
      <div className="flex flex-wrap gap-2">
        <SplitButton
          {...split('copy')}
          main={(className) => (
            <button
              type="button"
              disabled={textToSend(state, false) === null}
              onClick={() => copy(false)}
              className={className}
            >
              {state.copied ? 'Copied' : 'Copy'}
            </button>
          )}
          item={(className) => (
            <button
              type="button"
              role="menuitem"
              disabled={textToSend(state, true) === null}
              onClick={() => {
                dispatch({ type: 'menuClosed' });
                copy(true);
              }}
              className={className}
            >
              {WITH_TOOL_CALLS.copy}
            </button>
          )}
        />
        <SplitButton
          {...split('download')}
          main={(className) => downloadLink(false, className, 'Download')}
          item={(className) => downloadLink(true, className, WITH_TOOL_CALLS.download)}
        />
        {hasShareSheet ? (
          <SplitButton
            {...split('share')}
            main={(className) => (
              <button
                type="button"
                disabled={textToSend(state, false) === null}
                onClick={() => share(false)}
                className={className}
              >
                Share
              </button>
            )}
            item={(className) => (
              <button
                type="button"
                role="menuitem"
                disabled={textToSend(state, true) === null}
                onClick={() => {
                  dispatch({ type: 'menuClosed' });
                  share(true);
                }}
                className={className}
              >
                {WITH_TOOL_CALLS.share}
              </button>
            )}
          />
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

/**
 * A button with a chevron beside it that opens a one-item menu. The
 * caller draws the button and the item (a press or a download link) in
 * the classes it is handed; `label` names the chevron.
 */
function SplitButton({
  label,
  open,
  onToggle,
  onClose,
  main,
  item,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  main: (className: string) => ReactNode;
  item: (className: string) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useMenu(open, ref, onClose);
  return (
    <div ref={ref} className="relative flex">
      {main(`${buttonClass('secondary')} rounded-r-none`)}
      <button
        type="button"
        onClick={onToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More options: ${label}`}
        className={`${buttonClass('secondary')} -ml-px rounded-l-none px-1.5`}
      >
        <Icon path={ICONS.chevronDown} className="h-3.5 w-3.5" />
      </button>
      {open ? (
        // Opens upward: the row is the last thing in the dialog.
        <div
          role="menu"
          className={`${menuClass()} absolute bottom-full left-0 z-40 mb-1 w-56 p-1`}
        >
          {item(`${menuItemClass()} block w-full text-left`)}
        </div>
      ) : null}
    </div>
  );
}
