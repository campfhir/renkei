'use client';

/**
 * "Work so far" on a deliverable: what its bot was asked and what it
 * answered, newest first, for everyone on the project; and, for the
 * person who brought the bot in, the box to ask it for more. The rules
 * are bot-work.model.ts's.
 */

import { useCallback, useEffect, useReducer } from 'react';
import Link from 'next/link';
import { Icon, ICONS } from '@/components/icons';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { BOT_TASK_MAX_CHARS, type BotWorkView, type ProjectBotView } from '@/lib/projects/bots';
import { shortDay } from '@/lib/projects/plan';
import { Badge, Button, Card, Notice, Textarea, type BadgeTone } from '@renkei/ui';
import Markdown from '../../chat/_components/markdown';
import { askBody, initWork, looksAgain, newestFirst, workReducer } from './bot-work.model';

const LOOK_AGAIN_MS = 3_000;

const PHASE: Record<BotWorkView['phase'], { label: string; tone: BadgeTone }> = {
  queued: { label: 'About to start', tone: 'neutral' },
  working: { label: 'Working on it', tone: 'blue' },
  waiting: { label: 'Needs a person', tone: 'amber' },
  replied: { label: 'Answered', tone: 'green' },
  nothing: { label: 'Nothing to do', tone: 'neutral' },
  failed: { label: 'Could not finish', tone: 'red' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

export default function BotWork({
  projectId,
  deliverableId,
  helper,
  askRefusal,
  nameOf,
  today,
}: {
  projectId: string;
  deliverableId: string;
  /** The bot on the deliverable now; null for none. */
  helper: ProjectBotView | null;
  /** Why the person looking cannot ask it; null when they can. */
  askRefusal: string | null;
  nameOf: (subject: string) => string;
  today: string;
}) {
  const [state, dispatch] = useReducer(workReducer, undefined, initWork);
  const url = `/api/projects/${projectId}/deliverables/${deliverableId}/asks`;

  const load = useCallback(async () => {
    const result = await getJson<{ work: BotWorkView[] }>(url);
    if (result.data) dispatch({ type: 'loaded', work: result.data.work });
  }, [url]);

  // Handing the work to a bot starts it, so look again when the bot changes.
  const helperId = helper?.agentId ?? null;
  useEffect(() => {
    void load();
  }, [load, helperId]);

  const again = looksAgain(state);
  useEffect(() => {
    if (!again) return;
    const timer = setInterval(() => void load(), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [again, load]);

  const body = askBody(state);
  const ask = async () => {
    if (!body) return;
    dispatch({ type: 'sent' });
    const result = await sendJsonFull(url, 'POST', body);
    if (result.error) {
      dispatch({ type: 'failed', error: result.error });
      return;
    }
    dispatch({ type: 'asked' });
    await load();
  };

  const work = newestFirst(state);
  if (!helper && work.length === 0) return null;

  return (
    <Card padding="lg" role="region" aria-label="Work so far" title="Work so far">
      {helper && askRefusal === null ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void ask();
          }}
        >
          <Textarea
            aria-label={`Ask ${helper.name}`}
            rows={2}
            maxLength={BOT_TASK_MAX_CHARS}
            placeholder={`Ask ${helper.name} for something: a first draft, a summary, what is still missing…`}
            value={state.draft}
            onChange={(event) => dispatch({ type: 'typed', value: event.target.value })}
          />
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" disabled={!body} className="shrink-0">
              Ask
            </Button>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              It knows this deliverable and the project. What it does shows here for everyone.
            </span>
          </div>
          {state.error ? <Notice tone="error">{state.error}</Notice> : null}
        </form>
      ) : null}
      {work.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
          {state.work === null
            ? 'Loading…'
            : helper
              ? `${helper.name} has not started on this yet.`
              : null}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
          {work.map((item) => (
            <li key={item.runId} className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Icon path={ICONS.agent} className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                <span className="font-medium">{item.botName}</span>
                <Badge tone={PHASE[item.phase].tone}>{PHASE[item.phase].label}</Badge>
                <span className="flex-1" />
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {nameOf(item.askedBy)} asked · {shortDay(item.askedAt.slice(0, 10), today)}
                </span>
              </div>
              {item.task ? (
                <p className="whitespace-pre-wrap text-gray-600 dark:text-gray-400">
                  “{item.task}”
                </p>
              ) : null}
              {item.phase === 'waiting' ? (
                <p className="text-amber-800 dark:text-amber-300">{item.status}</p>
              ) : null}
              {item.reply ? (
                <div data-bot-reply>
                  <Markdown text={item.reply} />
                </div>
              ) : null}
              {item.runPath ? (
                <Link
                  href={item.runPath}
                  className="text-xs text-blue-600 hover:underline dark:text-blue-400"
                >
                  See how it worked
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
