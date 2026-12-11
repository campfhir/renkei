'use client';

/**
 * "Import" beside "New bot", a quiet second way in: paste a document
 * exported by a bot page's "Copy as Markdown" and get it back as a NEW bot
 * that is off — the definition block does the round trip, the server
 * re-validates through the same save path as every other create.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { reportFetchFailure } from '@/lib/fetch-json';
import { buttonClass } from '@renkei/ui';
import Modal from '@/components/modal';

export default function ImportAgentButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const importAnchor = useCoachAnchor('agents-import');
  const [markdown, setMarkdown] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ markdown }),
      });
      const body: { agentId?: string; error?: string; issues?: { message: string }[] } =
        await response.json().catch(() => ({}));
      if (!response.ok || !body.agentId) {
        reportFetchFailure(
          'POST',
          '/api/agents/import',
          response.status,
          body.error ?? 'Import failed.'
        );
        setError(
          body.issues?.length
            ? `${body.error ?? 'Invalid definition.'} ${body.issues.map((issue) => issue.message).join(' ')}`
            : (body.error ?? 'Import failed.')
        );
        return;
      }
      router.push(`/agents/${body.agentId}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${buttonClass('quiet', 'lg')} shrink-0`}
        {...importAnchor}
      >
        Import
      </button>
      {open ? (
        <Modal title="Import a bot" size="lg" dismissible={!busy} onClose={() => setOpen(false)}>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Paste a document exported with “Copy as Markdown”. The definition block at its end is
            what imports — the bot is created off, under a new name if the old one is taken, for you
            to review and turn on.
          </p>
          <textarea
            value={markdown}
            onChange={(event) => setMarkdown(event.target.value)}
            rows={12}
            placeholder="# My bot … ```json renkei-agent … ```"
            className="mt-3 w-full rounded-md border border-gray-300 bg-white p-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-900"
          />
          {error ? <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-900"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !markdown.trim()}
              onClick={submit}
              className={buttonClass()}
            >
              {busy ? 'Importing…' : 'Import'}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
