'use client';

import { useState } from 'react';
import { sendJson } from '@/lib/fetch-json';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { buttonClass, fieldClass } from '@renkei/ui';

const OPTIONS = [
  { days: 7, label: '1 week' },
  { days: 14, label: '2 weeks' },
  { days: 30, label: '1 month' },
  { days: 90, label: '3 months' },
];

export function RetentionForm({ current }: { current: number }) {
  const [value, setValue] = useState(current);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const retentionAnchor = useCoachAnchor('admin-oversight-retention');

  return (
    <div
      {...retentionAnchor}
      className="mt-8 rounded-md border border-gray-200 p-4 dark:border-gray-800"
    >
      <p className="text-sm font-semibold">Task history retention</p>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        How long the records of bots' tasks (including their step details) are kept before being
        deleted.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <select
          aria-label="Retention window"
          value={value}
          onChange={(event) => setValue(Number(event.target.value))}
          className={fieldClass('sm', true)}
        >
          {OPTIONS.map((option) => (
            <option key={option.days} value={option.days}>
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={state === 'saving' || value === current}
          onClick={async () => {
            setState('saving');
            setError(null);
            const failed = await sendJson(`/api/admin/agents/retention`, 'PUT', {
              agentRunRetentionDays: value,
            });
            if (failed) {
              setState('error');
              setError(failed);
            } else {
              setState('saved');
            }
          }}
          className={buttonClass()}
        >
          {state === 'saving' ? 'Saving…' : 'Save'}
        </button>
        {state === 'saved' ? <span className="text-xs text-green-600">Saved.</span> : null}
        {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
      </div>
    </div>
  );
}
