'use client';

/**
 * A local code space's chat's pane, where a repository's code pane would
 * be: the space's folder on the person's own machine (local-files.tsx,
 * tree over editor), under a header that says which machine and gives
 * the command that carries the chat on in a terminal there.
 */
import { useState } from 'react';
import { IconButton } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import LocalFiles from './local-files';
import type { Machine } from './local-files.model';

export default function LocalFilesPane({
  spaceId,
  machine,
  resumeCommand,
  layout,
  onClose,
}: {
  spaceId: string;
  /** The machine as the chat's watch last named it; the pane's own watch keeps it current. */
  machine: Machine | null;
  /** `renkei resume <code>`, for a terminal in the space's folder. */
  resumeCommand: string;
  /** Beside the chat, or the Files tab. */
  layout: 'split' | 'tab';
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(resumeCommand);
      setCopied(true);
    } catch {
      // No clipboard here: the command is on screen to select.
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="local-files-pane">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 px-3 dark:border-gray-800">
        <Icon path={ICONS.computer} className="h-4 w-4 shrink-0 text-gray-500" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {machine ? (
            <>
              Files on {machine.label}{' '}
              <code className="font-normal text-gray-500 dark:text-gray-400">{machine.root}</code>
            </>
          ) : (
            'Files on your machine'
          )}
        </h2>
        {layout === 'split' ? (
          <IconButton label="Hide the files" size="sm" onClick={onClose}>
            <Icon path={ICONS.close} className="h-4 w-4" />
          </IconButton>
        ) : null}
      </header>
      <p
        className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400"
        data-testid="chat-resume-command"
      >
        <span>Carry on in a terminal in the space’s folder:</span>
        <code className="rounded bg-white px-1.5 py-0.5 font-mono text-gray-900 select-all dark:bg-gray-950 dark:text-gray-100">
          {resumeCommand}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </p>
      <LocalFiles spaceId={spaceId} machine={machine} layout="pane" />
    </div>
  );
}
