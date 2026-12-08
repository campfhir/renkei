/**
 * The strip under a local code project's header, where a repository's
 * checkout would be: says where the files are, since nothing on the page
 * can show them.
 */
export default function LocalStrip() {
  return (
    <section
      className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-800 dark:bg-gray-900/40"
      data-testid="code-local-strip"
    >
      <h2 className="text-sm font-semibold">On your machine</h2>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        This project’s files stay on the machine it was started from; nothing is cloned or stored
        here. Its chats are run from the Renkei CLI in the project’s folder, and kept here to read.
      </p>
    </section>
  );
}
