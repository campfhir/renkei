'use client';

import React, { useState } from 'react';
import { useRefresh } from '@/lib/use-refresh';
import { reportFetchFailure } from '@/lib/fetch-json';
import { buttonClass } from '@renkei/ui';

/**
 * Archive/unarchive control for one decided card. Archiving only changes
 * whether the card occupies the feed — the decision and its audit trail are
 * untouched, and the history view still shows everything.
 */
export default function ArchiveAction({
  itemId,
  archived,
}: {
  itemId: string;
  archived: boolean;
}): React.ReactNode {
  const { refresh, pending } = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/actionable-items/${itemId}/archive`, {
        method: archived ? 'DELETE' : 'POST',
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        let message = `Request failed (${response.status})`;
        if (typeof body === 'object' && body !== null) {
          const record: Record<string, unknown> = { ...body };
          if (typeof record.error === 'string') message = record.error;
        }
        reportFetchFailure(
          archived ? 'DELETE' : 'POST',
          `/api/actionable-items/${itemId}/archive`,
          response.status,
          message
        );
        setError(message);
        return;
      }
      refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex items-center gap-2">
      <button
        onClick={() => void toggle()}
        disabled={busy || pending}
        className={buttonClass('secondary', 'sm')}
      >
        {archived ? 'Unarchive' : 'Archive'}
      </button>
      {error && <span className="text-xs text-red-700 dark:text-red-300">{error}</span>}
    </div>
  );
}
