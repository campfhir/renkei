'use client';

/**
 * Over a local chat's code pane's tree, where a repository's chat has its
 * branch: which machine the files are on, its folder, whether its CLI is
 * on the line now, and the command that carries the chat on in a
 * terminal there (`renkei resume <code>`).
 */
import { useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import type { WatchedMachine } from '@/lib/code/local/files-watch';

export default function LocalMachineHeading({
  machine,
  resumeCommand,
}: {
  /** As the space's files watch last said; null before it says, or when none ever connected. */
  machine: WatchedMachine | null;
  resumeCommand: string;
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
    <div className="mb-3 px-1" data-testid="pane-machine">
      <h3
        className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500"
        title={machine ? `${machine.label}: ${machine.root}` : undefined}
      >
        <Icon path={ICONS.computer} className="h-3 w-3 shrink-0" />
        <span className="truncate normal-case tracking-normal">
          {machine ? machine.label : 'Your machine'}
        </span>
        {machine ? (
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${machine.connected ? 'bg-green-500' : 'bg-gray-400'}`}
            title={machine.connected ? 'Connected' : 'Not connected'}
            aria-label={machine.connected ? 'Connected' : 'Not connected'}
          />
        ) : null}
      </h3>
      {machine ? (
        <p className="mt-0.5 truncate font-mono text-[11px] text-gray-500" title={machine.root}>
          {machine.root}
        </p>
      ) : null}
      {machine && !machine.connected ? (
        <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
          Not connected: start the Renkei CLI there to see and change the files.
        </p>
      ) : null}
      <div
        className="mt-2 rounded-md border border-gray-200 bg-gray-50 px-2 py-1.5 text-[11px] text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400"
        data-testid="chat-resume-command"
      >
        <p>Carry on in a terminal in this folder:</p>
        <p className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate font-mono text-gray-900 select-all dark:text-gray-100">
            {resumeCommand}
          </code>
          <button
            type="button"
            onClick={() => void copy()}
            className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-400"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </p>
      </div>
    </div>
  );
}
