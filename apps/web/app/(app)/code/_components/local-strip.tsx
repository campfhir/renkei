'use client';

/**
 * The strip under a local code project's header, where a repository's
 * checkout would be: says where the files are — the folder on which
 * machine, known even while it is away — and whether that machine is
 * connected now, kept current by the project's files watch, since its
 * chats and its Files tab can only work in the files while it is.
 */
import { useEffect, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import type { WatchedMachine } from '@/lib/code/local/files-watch';
import { subscribeFilesWatch } from '@/lib/code/local/files-watch-client';

export default function LocalStrip({
  projectId,
  machine: initial,
}: {
  projectId: string;
  /** The viewer's own machine as last connected; null when they never connected one. */
  machine: WatchedMachine | null;
}) {
  const [machine, setMachine] = useState(initial);
  useEffect(
    () =>
      subscribeFilesWatch(projectId, (event) => {
        if (event.type === 'machine') setMachine(event.machine);
      }),
    [projectId]
  );
  return (
    <section
      className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-800 dark:bg-gray-900/40"
      data-testid="code-local-strip"
    >
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <Icon path={ICONS.computer} className="h-4 w-4 shrink-0" />
        On your machine
      </h2>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        This project’s files stay on your machine; nothing is cloned or stored here. Its chats and
        its Files tab read, change and run things there, as you, while the Renkei CLI is running in
        the project’s folder.
      </p>
      <p className="mt-1 text-xs" data-testid="code-local-machine">
        {machine ? (
          <>
            {machine.connected ? 'Connected' : 'Not connected'}:{' '}
            <span className="font-medium">{machine.label}</span>,{' '}
            <code className="break-all" data-testid="code-local-root">
              {machine.root}
            </code>
            {machine.connected ? null : ' — start the Renkei CLI there to work in its files.'}
          </>
        ) : (
          'No machine connected. Start the Renkei CLI in the project’s folder to work in its files.'
        )}
      </p>
    </section>
  );
}
