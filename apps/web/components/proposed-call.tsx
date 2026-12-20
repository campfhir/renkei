/**
 * One call a bot wants to make, or made, with its arguments laid out for
 * a person: an email as To, Cc, subject and body; a Jira issue as its
 * project, summary, description and fields; anything else as a list of
 * `label: value` rows. Which layout a tool gets is cards.model.ts
 * (proposedCallView). Drawn on an approval card under "Needs you", on the
 * card a bot's ask puts in a chat, and in a task's steps.
 */

import React from 'react';
import type { FieldRow, ProposedCallView } from '@/app/(app)/cards.model';

/** `label: value` rows — mirrors an MCP preview card's own field list. */
function FieldRows({ rows }: { rows: FieldRow[] }): React.ReactNode {
  if (rows.length === 0) return null;
  return (
    <dl className="mt-2 space-y-1 text-xs text-gray-600 dark:text-gray-400">
      {rows.map((row) => (
        <div key={row.label} className="flex gap-1 break-words">
          <dt className="shrink-0 font-medium text-gray-700 dark:text-gray-300">{row.label}:</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One action's arguments, drawn for its tool family. */
export default function ProposedCall({ call }: { call: ProposedCallView }): React.ReactNode {
  if (call.kind === 'issue') {
    return (
      <>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          {call.summary && <p className="min-w-0 break-words font-medium">{call.summary}</p>}
          {call.subtitle && (
            <span className="shrink-0 rounded-sm bg-gray-200 px-1.5 py-0.5 font-mono text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">
              {call.subtitle}
            </span>
          )}
        </div>
        {call.description && (
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-400">
            {call.description}
          </p>
        )}
        <FieldRows rows={call.rows} />
      </>
    );
  }
  if (call.kind === 'email') {
    return (
      <>
        <FieldRows rows={call.rows} />
        {call.subject && <p className="mt-2 break-words font-medium">{call.subject}</p>}
        {call.body && (
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-400">
            {call.body}
          </p>
        )}
      </>
    );
  }
  return <FieldRows rows={call.rows} />;
}
