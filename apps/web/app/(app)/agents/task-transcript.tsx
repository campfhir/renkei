'use client';

/**
 * "How it did it", drawn the way the chat draws a reply
 * (chat/_components/message-list.tsx): the bot's words as Markdown, each
 * tool it called as one line with its icon — what it did and what it was
 * about — and what it asked for folded under the line, the only fold
 * here. What came back sits beneath the line as a bubble; one that did not
 * work reads red. The changes it staged are drawn where it staged them,
 * with who let them through.
 *
 * What it shows and in what order is task-transcript.model.ts, tested in
 * node; this file renders it and keeps which long bubbles are open. Drawn
 * whole from the data the page was served with: nothing is fetched.
 */

import { useReducer, type ReactNode } from 'react';
import { Icon, ICONS } from '@/components/icons';
import ProposedCall from '@/components/proposed-call';
import Markdown from '@/app/(app)/chat/_components/markdown';
import { toolIconFor } from '@/app/(app)/chat/_components/message-list.model';
import { formatDurationMs } from '@/lib/duration';
import { stepNote } from '@/lib/bots/task-story';
import { badgeClass } from '@renkei/ui';
import { StatusPill } from './run-timeline';
import {
  initialTranscriptState,
  isOpen,
  transcriptReducer,
  type Clamp,
  type TranscriptBatch,
  type TranscriptCall,
  type TranscriptEntry,
  type TranscriptResult,
} from './task-transcript.model';

/** A long bubble's body, cut to a few lines until "Show all" is pressed. */
function Clamped({
  clamp,
  open,
  onToggle,
  children,
}: {
  clamp: Clamp | null;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  if (!clamp) return children;
  return (
    <>
      <div
        className={
          open
            ? ''
            : 'max-h-48 overflow-hidden [mask-image:linear-gradient(to_bottom,black_65%,transparent)]'
        }
      >
        {children}
      </div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="mt-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
      >
        {open ? 'Show less' : clamp.showAll}
      </button>
    </>
  );
}

/** What came back from a call, as a bubble under its line. */
function ResultBubble({
  result,
  open,
  onToggle,
}: {
  result: TranscriptResult;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      data-result-bubble={result.error ? 'error' : 'done'}
      className={`ml-6 mt-1 max-w-full rounded-2xl rounded-tl-sm border px-3 py-2 text-sm ${
        result.error
          ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200'
          : 'border-gray-200 bg-gray-50 text-gray-800 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200'
      }`}
    >
      <Clamped clamp={result.clamp} open={open} onToggle={onToggle}>
        {result.shape === 'markdown' ? (
          <Markdown text={result.text} />
        ) : (
          <pre
            className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
              result.shape === 'json' ? 'font-mono text-xs' : 'font-sans'
            }`}
          >
            {result.text}
          </pre>
        )}
      </Clamped>
    </div>
  );
}

/** One tool it called, or one change it staged: a line, its arguments folded under it. */
function CallLine({ entry }: { entry: TranscriptCall }) {
  const note = stepNote(entry.state);
  const failed = entry.state === 'failed';
  const hasArguments = entry.call !== null || entry.raw !== null || entry.reason !== null;
  const line = (
    <>
      <Icon path={ICONS[toolIconFor(entry.tool)]} className="h-3.5 w-3.5 shrink-0" />
      <span
        title={entry.tool}
        className={`shrink-0 font-medium ${
          failed
            ? 'text-red-700 dark:text-red-400'
            : entry.state === 'not-made'
              ? 'text-gray-500 line-through'
              : 'text-gray-900 dark:text-gray-100'
        }`}
      >
        {entry.what}
      </span>
      {entry.about ? (
        <span className="min-w-0 truncate text-gray-500" title={entry.about}>
          · {entry.about}
        </span>
      ) : null}
      {entry.change && entry.state === 'done' ? (
        <span className={`shrink-0 ${badgeClass('amber', 'soft', 'sm')}`}>changed something</span>
      ) : null}
      {entry.builtIn ? (
        <span className={`shrink-0 ${badgeClass('neutral', 'soft', 'sm')}`}>built-in</span>
      ) : null}
      {note ? (
        <span className={`shrink-0 text-xs ${failed ? 'text-red-600 dark:text-red-400' : ''}`}>
          {note}
        </span>
      ) : null}
      {entry.durationMs !== null && entry.durationMs > 0 ? (
        <span className="shrink-0 text-xs text-gray-400" data-call-duration>
          {formatDurationMs(entry.durationMs)}
        </span>
      ) : null}
    </>
  );
  if (!hasArguments) {
    return (
      <div className="chat-fold">
        <div className="chat-fold-static flex-wrap">{line}</div>
      </div>
    );
  }
  return (
    <details className={`chat-fold ${failed ? 'chat-fold-error' : ''}`}>
      <summary className="flex-wrap">
        {line}
        <Icon
          path={ICONS.chevron}
          className="chat-fold-chevron ml-auto h-3.5 w-3.5 text-gray-400"
        />
      </summary>
      <div className="ml-6 rounded-md border border-gray-200 bg-white text-gray-700 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-300">
        {entry.reason ? <p className="text-xs">{entry.reason}</p> : null}
        {entry.call ? <ProposedCall call={entry.call} /> : null}
        {entry.raw ? (
          <p className="break-all font-mono text-xs text-gray-600 dark:text-gray-400">
            {entry.raw}
          </p>
        ) : null}
      </div>
    </details>
  );
}

/** A batch of changes it staged: what for, and who let it through. */
function BatchNote({ entry }: { entry: TranscriptBatch }) {
  return (
    <div
      data-testid="staged-batch"
      className="rounded-md border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs text-gray-700 dark:border-amber-900 dark:bg-amber-950/20 dark:text-gray-300"
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
          {entry.heading}
        </span>
        <StatusPill status={entry.status} />
      </p>
      {entry.hidden ? <p className="mt-1 italic text-gray-400">Details hidden.</p> : null}
      {entry.summary ? (
        <p className="mt-1 whitespace-pre-wrap break-words">{entry.summary}</p>
      ) : null}
      <p className="mt-1 text-gray-600 dark:text-gray-400">{entry.verdict}</p>
      {entry.reason ? <p className="text-gray-500">{entry.reason}</p> : null}
      {entry.comment ? <p className="mt-1 italic">Note: “{entry.comment}”</p> : null}
    </div>
  );
}

export default function TaskTranscript({ entries }: { entries: TranscriptEntry[] }) {
  const [state, dispatch] = useReducer(transcriptReducer, initialTranscriptState);
  const toggle = (key: string) => () => dispatch({ type: 'toggle', key });
  return (
    <ol aria-label="What it did, in order" className="space-y-2 text-sm">
      {entries.map((entry) => {
        switch (entry.kind) {
          case 'words':
            return (
              <li key={entry.key} data-transcript="words" data-reply-text>
                <Markdown text={entry.text} />
              </li>
            );
          case 'thinking':
            return (
              <li
                key={entry.key}
                data-transcript="thinking"
                className="whitespace-pre-wrap break-words text-gray-500 dark:text-gray-400"
              >
                <Clamped
                  clamp={entry.clamp}
                  open={isOpen(state, entry.key)}
                  onToggle={toggle(entry.key)}
                >
                  {entry.text}
                </Clamped>
              </li>
            );
          case 'note':
            return (
              <li
                key={entry.key}
                data-transcript="note"
                className="rounded-md border border-dashed border-gray-300 px-3 py-2 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-400"
              >
                <p className="font-medium text-gray-700 dark:text-gray-300">{entry.label}</p>
                <Clamped
                  clamp={entry.clamp}
                  open={isOpen(state, entry.key)}
                  onToggle={toggle(entry.key)}
                >
                  <p className="mt-0.5 whitespace-pre-wrap break-words">{entry.text}</p>
                </Clamped>
              </li>
            );
          case 'call':
            return (
              <li key={entry.key} data-transcript="call" data-task-step={entry.state}>
                <CallLine entry={entry} />
                {entry.result ? (
                  <ResultBubble
                    result={entry.result}
                    open={isOpen(state, entry.key)}
                    onToggle={toggle(entry.key)}
                  />
                ) : null}
              </li>
            );
          case 'batch':
            return (
              <li key={entry.key} data-transcript="batch">
                <BatchNote entry={entry} />
              </li>
            );
          case 'hidden':
            return (
              <li key={entry.key} className="text-xs text-gray-500 dark:text-gray-400">
                {entry.calls} {entry.calls === 1 ? 'step is' : 'steps are'} not shown to you.
              </li>
            );
          case 'finish':
            return (
              <li
                key={entry.key}
                data-transcript="finish"
                className={`flex items-center gap-1.5 text-xs font-medium ${
                  entry.failed
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-green-700 dark:text-green-400'
                }`}
              >
                <Icon path={entry.failed ? ICONS.close : ICONS.check} className="h-3.5 w-3.5" />
                {entry.text}
              </li>
            );
        }
      })}
    </ol>
  );
}
