'use client';

/**
 * The "more" menu at the end of a bot's header, after Message and Edit:
 * the things done to a bot now and then. Start a task now (the bot's old
 * Run now), Share for its owner, and Copy as Markdown.
 *
 * A row that leads somewhere closes the menu, and what it led to is drawn
 * beside the button, not in the menu: the link to the task that started,
 * the sharing dialog. Copy stays open so its row can say "Copied".
 */

import { useCallback, useRef, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { MenuItem, buttonClass, menuClass, useMenu } from '@renkei/ui';
import CopyMarkdownButton from './copy-markdown-button';
import { ShareAgentModal } from './share-agent';
import { StartTaskOutcome, useStartTask } from './run-now-button';

export default function BotActions({
  agentId,
  agentName,
  markdown,
  canStart,
  canShare,
}: {
  agentId: string;
  agentName: string;
  /** The bot's whole definition, written on the server (lib/agents/export-markdown.ts). */
  markdown: string;
  /** Whether it can be started by hand (bot-page.model.ts canStartByHand). */
  canStart: boolean;
  /** Sharing is the owner's. */
  canShare: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useMenu(open, root, close);
  const task = useStartTask(agentId);
  // The tour's "start it by hand" step points at the menu that holds it.
  const menuAnchor = useCoachAnchor('agent-run-now');

  return (
    <div className="flex flex-col items-end gap-1">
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
                title="Start a task now, without waiting for what it watches."
                onClick={() => {
                  close();
                  void task.start();
                }}
                className="whitespace-nowrap text-sm"
              >
                <Icon path={ICONS.play} className="h-4 w-4 text-gray-400" />
                Start a task now
              </MenuItem>
            ) : null}
            {canShare ? (
              <MenuItem
                onClick={() => {
                  close();
                  setSharing(true);
                }}
                className="whitespace-nowrap text-sm"
              >
                <Icon path={ICONS.share} className="h-4 w-4 text-gray-400" />
                Share
              </MenuItem>
            ) : null}
            <CopyMarkdownButton markdown={markdown} />
          </div>
        ) : null}
      </div>
      <StartTaskOutcome agentId={agentId} agentName={agentName} task={task} />
      {task.busy && !task.confirmMessage ? (
        <span role="status" className="text-xs text-gray-500 dark:text-gray-400">
          Starting…
        </span>
      ) : null}
      {sharing ? <ShareAgentModal agentId={agentId} onClose={() => setSharing(false)} /> : null}
    </div>
  );
}
