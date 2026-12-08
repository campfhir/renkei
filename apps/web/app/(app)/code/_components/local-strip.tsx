/**
 * The strip under a local code project's header, where a repository's
 * checkout would be: says where the files are, and whether the person's
 * machine is connected now (as it stood when the page was loaded), since
 * its chats can only work in the files while it is.
 */
import { Icon, ICONS } from '@/components/icons';

export default function LocalStrip({
  machine,
}: {
  /** The viewer's own connected machine; null when their CLI is not running. */
  machine: { label: string; root: string } | null;
}) {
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
        This project’s files stay on your machine; nothing is cloned or stored here. Its chats read,
        change and run things there, as you, while the Renkei CLI is running in the project’s
        folder.
      </p>
      <p className="mt-1 text-xs" data-testid="code-local-machine">
        {machine ? (
          <>
            Connected: <span className="font-medium">{machine.label}</span>,{' '}
            <code className="break-all">{machine.root}</code>
          </>
        ) : (
          'No machine connected. Start the Renkei CLI in the project’s folder to work in its files.'
        )}
      </p>
    </section>
  );
}
