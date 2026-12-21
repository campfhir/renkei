/**
 * "What it does" under a bot's name, over its tabs: the bot in a sentence
 * or two. It is only read: the summary is written from the bot's
 * instructions when they are saved. Its owner changes the bot with the
 * button under it (change-what-it-does.tsx).
 */

import type { StoredAgent } from '@/lib/agents/store';
import ChangeWhatItDoes from './change-what-it-does';

export default function WhatItDoes({
  agent,
  watchLines,
  canEdit,
}: {
  agent: StoredAgent;
  watchLines: string[];
  canEdit: boolean;
}): React.ReactNode {
  return (
    <section aria-labelledby="bot-does" className="mb-5 max-w-3xl">
      <h2 id="bot-does" className="text-xs font-semibold text-gray-600 dark:text-gray-400">
        What it does
      </h2>
      {agent.description ? (
        <p className="mt-1.5 break-words text-sm text-gray-800 dark:text-gray-200">
          {agent.description}
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-gray-500 dark:text-gray-400">
          No summary yet. One is written when its instructions are saved.
        </p>
      )}
      {canEdit ? (
        <ChangeWhatItDoes agent={agent} watchLines={watchLines} className="mt-2.5" />
      ) : null}
    </section>
  );
}
