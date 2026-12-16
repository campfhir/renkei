'use client';

import React, { useState } from 'react';
import { useRefresh } from '@/lib/use-refresh';
import { reportFetchFailure } from '@/lib/fetch-json';
import { buttonClass, fieldClass } from '@renkei/ui';

/**
 * why: approval needs a Jira project key because the classifier cannot know
 * which project an issue belongs in, so that choice stays with the human.
 *
 * invariant: `dismissOnly` is the informational card: there is nothing to
 * execute, and dismissing is the acknowledgment.
 */
export default function CardActions({
  itemId,
  dismissOnly = false,
}: {
  itemId: string;
  dismissOnly?: boolean;
}): React.ReactNode {
  const { refresh, pending } = useRefresh();
  const [projectKey, setProjectKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: 'approve' | 'dismiss'): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/actionable-items/${itemId}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          decision === 'approve'
            ? { decision, projectKey: projectKey.trim().toUpperCase() }
            : { decision }
        ),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        let message = `Request failed (${response.status})`;
        if (typeof body === 'object' && body !== null) {
          const record: Record<string, unknown> = { ...body };
          if (typeof record.error === 'string') message = record.error;
        }
        reportFetchFailure(
          'POST',
          `/api/actionable-items/${itemId}/decision`,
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
    <div className="flex flex-wrap items-center gap-2">
      {!dismissOnly && (
        <>
          <input
            value={projectKey}
            onChange={(e) => setProjectKey(e.target.value)}
            placeholder="Project key (e.g. SCRUM)"
            className={fieldClass('sm', true)}
          />
          <button
            onClick={() => void decide('approve')}
            disabled={busy || projectKey.trim().length === 0}
            className={buttonClass()}
          >
            Approve → create issue
          </button>
        </>
      )}
      <button
        onClick={() => void decide('dismiss')}
        disabled={busy || pending}
        className={buttonClass('secondary')}
      >
        Dismiss
      </button>
      {error && <span className="text-sm text-red-700 dark:text-red-300">{error}</span>}
    </div>
  );
}
