'use client';

/**
 * The "more" menu at the end of a bot's header, after Message and Edit:
 * the things done to a bot now and then. Check for work now (the bot's old
 * Run now), Share for its owner, Copy as Markdown, and, last and in red,
 * Delete for its owner.
 *
 * A row that leads somewhere closes the menu, and what it led to is drawn
 * under the buttons on a line of its own, not in the menu: the link to the
 * task that started.
 * Share goes to the bot's Team tab. Copy stays open so its row can say "Copied".
 * Delete asks in a dialog before anything is deleted (delete-bot.model.ts);
 * a bot that was deleted leaves the person on their list of bots.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import { Icon, ICONS } from '@/components/icons';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import {
  Button,
  MenuItem,
  Notice,
  buttonClass,
  menuClass,
  menuItemClass,
  useMenu,
} from '@renkei/ui';
import {
  DELETE_WARNING,
  canPress,
  confirmLabel,
  deleteBotReducer,
  initialDeleteBot,
} from './delete-bot.model';
import CopyMarkdownButton from './copy-markdown-button';
import { StartTaskOutcome, useStartTask } from './run-now-button';

export default function BotActions({
  agentId,
  agentName,
  markdown,
  canStart,
  canShare,
  canDelete,
}: {
  agentId: string;
  agentName: string;
  /** The bot's whole definition, written on the server (lib/agents/export-markdown.ts). */
  markdown: string;
  /** Whether it can be started by hand (bot-page.model.ts canStartByHand). */
  canStart: boolean;
  /** Sharing is the owner's. */
  canShare: boolean;
  /** Deleting is the owner's. */
  canDelete: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useMenu(open, root, close);
  const task = useStartTask(agentId);
  const [removal, dispatch] = useReducer(deleteBotReducer, initialDeleteBot);
  const router = useRouter();
  // The bot is gone: its page has nothing left to show.
  useEffect(() => {
    if (removal.deleted) router.replace('/agents');
  }, [removal.deleted, router]);

  const remove = async () => {
    dispatch({ type: 'sent' });
    const result = await sendJsonFull(`/api/agents/${agentId}`, 'DELETE');
    dispatch({ type: 'answered', error: result.error });
  };
  // The tour's "start it by hand" step points at the menu that holds it.
  const menuAnchor = useCoachAnchor('agent-run-now');

  return (
    <>
      <div ref={root} className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`More for ${agentName}`}
          title="More"
          onClick={() => setOpen((current) => !current)}
          className={`${buttonClass('secondary')} inline-flex items-center`}
          {...menuAnchor}
        >
          <Icon path={ICONS.moreHorizontal} className="h-5 w-5" />
        </button>
        {open ? (
          <div
            role="menu"
            aria-label={`More for ${agentName}`}
            className={`${menuClass()} absolute right-0 top-full z-20 mt-1 flex w-max flex-col p-1`}
          >
            {canStart ? (
              <MenuItem
                disabled={task.busy}
                title="Have it look for work now, without waiting for what it watches."
                onClick={() => {
                  close();
                  void task.start();
                }}
                className="whitespace-nowrap text-sm"
              >
                <Icon path={ICONS.play} className="h-4 w-4 text-gray-400" />
                Check for work now
              </MenuItem>
            ) : null}
            {canShare ? (
              // Sharing has a tab of its own; the row takes the person there.
              <Link
                role="menuitem"
                href={`/agents/${agentId}?tab=team`}
                onClick={close}
                className={`${menuItemClass()} flex w-full items-center gap-2 whitespace-nowrap text-sm`}
              >
                <Icon path={ICONS.share} className="h-4 w-4 text-gray-400" />
                Share
              </Link>
            ) : null}
            <CopyMarkdownButton markdown={markdown} />
            {canDelete ? (
              <MenuItem
                onClick={() => {
                  close();
                  dispatch({ type: 'asked' });
                }}
                className="whitespace-nowrap text-sm text-red-600 dark:text-red-400"
              >
                <Icon path={ICONS.trash} className="h-4 w-4" />
                Delete
              </MenuItem>
            ) : null}
          </div>
        ) : null}
      </div>
      {removal.asking ? (
        <Modal
          title={`Delete “${agentName}”?`}
          size="sm"
          dismissible={canPress(removal)}
          onClose={() => dispatch({ type: 'cancelled' })}
        >
          <p className="text-sm text-gray-600 dark:text-gray-400">{DELETE_WARNING}</p>
          {removal.error ? (
            <Notice tone="error" className="mt-3">
              {removal.error}
            </Notice>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={!canPress(removal)}
              onClick={() => dispatch({ type: 'cancelled' })}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={!canPress(removal)}
              onClick={() => void remove()}
            >
              {confirmLabel(removal)}
            </Button>
          </div>
        </Modal>
      ) : null}
      {/* Under the buttons, on a line of its own, so it never pushes them apart. */}
      <div className="flex basis-full flex-col gap-1 empty:hidden sm:items-end">
        <StartTaskOutcome agentId={agentId} agentName={agentName} task={task} />
        {task.busy && !task.confirmMessage && !task.startedRunId ? (
          <span role="status" className="text-xs text-gray-500 dark:text-gray-400">
            Starting…
          </span>
        ) : null}
      </div>
    </>
  );
}
