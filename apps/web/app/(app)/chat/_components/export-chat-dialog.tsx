'use client';

/**
 * The chat's Export: the whole thread as Markdown, with or without its
 * tool calls, copied to the clipboard or downloaded. Copy is built here
 * from the messages the thread already holds, so it is written in the
 * press itself; Download is a DownloadLink to the export route, which in
 * the iOS home-screen app opens the share sheet. Rules: export-chat-dialog.model.ts.
 */

import { useReducer } from 'react';
import { Switch, buttonClass } from '@renkei/ui';
import Modal from '@/components/modal';
import DownloadLink from '@/components/download-link';
import { chatMarkdown, exportFilename } from '@/lib/chat/export-markdown';
import type { ChatMessageView } from '@/lib/chat/views';
import { exportChatReducer, exportHref, initialExportChat } from './export-chat-dialog.model';

export default function ExportChatDialog({
  chatId,
  title,
  messages,
  onClose,
}: {
  chatId: string;
  title: string | null;
  messages: ChatMessageView[];
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(exportChatReducer, initialExportChat);
  const copy = () => {
    const text = chatMarkdown(title, messages, { toolCalls: state.toolCalls });
    if (!navigator.clipboard) {
      dispatch({ type: 'copyFailed' });
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => dispatch({ type: 'copied' }),
      () => dispatch({ type: 'copyFailed' })
    );
  };
  return (
    <Modal title="Export chat" size="sm" onClose={onClose}>
      <label className="flex items-center gap-3 text-sm">
        <Switch
          label="Include tool calls"
          checked={state.toolCalls}
          onChange={(on) => dispatch({ type: 'toolCallsSet', on })}
        />
        Include tool calls
      </label>
      {state.error ? (
        <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={copy} className={buttonClass('secondary')}>
          {state.copied ? 'Copied' : 'Copy'}
        </button>
        <DownloadLink
          href={exportHref(chatId, state)}
          filename={exportFilename(title)}
          className={`${buttonClass('primary')} data-[pending]:opacity-60`}
        >
          Download
        </DownloadLink>
      </div>
    </Modal>
  );
}
