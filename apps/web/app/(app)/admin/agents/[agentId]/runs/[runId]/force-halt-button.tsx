'use client';

/**
 * The one non-read-only control on the admin run page — see
 * lib/agents/force-halt.ts for why it exists and what it bypasses. Confirms
 * first: unlike the owner's Cancel button, this can end a run whose queue
 * job still looks live, so a stray click is worth one extra step to catch.
 */

import { useState } from 'react';
import { useRefresh } from '@/lib/use-refresh';
import { sendJsonFull } from '@/lib/fetch-json';
import { buttonClass } from '@renkei/ui';

export default function ForceHaltButton({ agentId, runId }: { agentId: string; runId: string }) {
  const { refresh, pending } = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const forceHalt = async () => {
    if (busy) return;
    if (
      !window.confirm(
        'Force halt this task? Only use this when it is genuinely stuck — it stops the task immediately, even if a worker still appears to be processing it.'
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await sendJsonFull<{ ok: true }>(
      `/api/admin/agents/${agentId}/runs/${runId}/force-halt`,
      'POST'
    );
    setBusy(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    refresh();
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void forceHalt()}
        disabled={busy || pending}
        title="Force this task to a stop — for a task that is genuinely stuck and won't cancel on its own"
        className={buttonClass('danger', 'sm')}
      >
        {busy || pending ? 'Halting…' : 'Force halt'}
      </button>
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}
