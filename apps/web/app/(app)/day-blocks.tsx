'use client';

/**
 * "Your day" on Home: the day's meetings as blocks on a strip of the
 * person's working hours. A block is as tall as its meeting is long and
 * meetings that overlap stand side by side, so a full morning and a free
 * afternoon show without a time being read. What takes the whole day is
 * a row of its own over the strip, one under another. A block's words wrap and end
 * in an ellipsis where the block runs out; resting on it says the whole
 * line, and pressing it opens the day in full.
 *
 * Where the blocks sit is day-blocks.model.ts.
 */

import React, { useState } from 'react';
import { cardClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { dayInWords, layoutDay, linesThatFit, nowOnStrip, type DayEvent } from './day-blocks.model';

/** How tall an hour is drawn. */
const HOUR_PX = 48;

/** The minutes after midnight it is now, where the person is. */
function minutesNow(timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const minutes = read('hour') * 60 + read('minute');
    return Number.isFinite(minutes) ? minutes : null;
  } catch {
    return null;
  }
}

export default function DayBlocks({
  events,
  activeHours,
  timeZone,
}: {
  events: readonly DayEvent[];
  activeHours: { from: number; to: number };
  timeZone: string;
}) {
  /** The meeting whose block was pressed (by its place in the day), or 'all' for the "+n more" mark. */
  const [open, setOpen] = useState<string | null>(null);
  const day = layoutDay(events, activeHours);
  const height = ((day.to - day.from) / 60) * HOUR_PX;
  const minutes = minutesNow(timeZone);
  const now = minutes === null ? null : nowOnStrip(day, minutes);

  return (
    <section aria-labelledby="home-day" className={cardClass()}>
      <h2 id="home-day" className="text-sm font-semibold text-gray-600 dark:text-gray-400">
        Your day
      </h2>
      <p className="sr-only">{dayInWords(day)}</p>
      {day.wholeDays.length > 0 ? (
        <ul className="mt-3 space-y-1" aria-label="All day">
          {day.wholeDays.map(({ title, canceled }) => (
            <li key={title}>
              <button
                type="button"
                onClick={() => setOpen(`All day|${title}`)}
                className="block w-full truncate rounded-md border-l-[3px] border-teal-600 bg-teal-100 px-1.5 py-0.5 text-left text-xs leading-4 font-medium text-teal-950 hover:bg-teal-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-600 dark:border-teal-400 dark:bg-teal-900/50 dark:text-teal-50 dark:hover:bg-teal-900/80"
              >
                <span
                  title={`${title} · All day`}
                  className={canceled ? 'line-through opacity-60' : undefined}
                >
                  {title}
                  <span className="sr-only">, all day{canceled ? ', canceled' : ''}</span>
                </span>
              </button>
            </li>
          ))}
          {day.moreWholeDays > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => setOpen('all')}
                className="text-xs font-medium text-gray-600 hover:underline dark:text-gray-400"
              >
                +{day.moreWholeDays} more all day
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="relative mt-3" style={{ height }}>
        {day.hours.map((hour) => (
          <div
            key={hour.label}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-gray-200 dark:border-gray-800"
            style={{ top: `${hour.top * 100}%` }}
          >
            <span className="absolute -top-px left-0 pt-0.5 text-[11px] leading-none text-gray-500 tabular-nums dark:text-gray-400">
              {hour.label}
            </span>
          </div>
        ))}
        <ul className="absolute inset-y-0 right-0 left-12">
          {day.blocks.map((block) => {
            const key = `${block.when}|${block.title}`;
            const blockPx = block.height * height;
            return (
              <li
                key={key}
                className="absolute p-px"
                style={{
                  top: `${block.top * 100}%`,
                  height: `${block.height * 100}%`,
                  left: `${(block.column / block.columns) * 100}%`,
                  width: `${100 / block.columns}%`,
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpen(key)}
                  className={`flex h-full w-full items-start overflow-hidden rounded-md border-l-[3px] ${block.canceled ? 'opacity-60' : ''} border-blue-600 bg-blue-100 px-1.5 py-0.5 text-left text-xs leading-4 font-medium text-blue-950 hover:bg-blue-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:border-blue-400 dark:bg-blue-900/50 dark:text-blue-50 dark:hover:bg-blue-900/80`}
                >
                  <span
                    title={`${block.title} · ${block.when}`}
                    className={`break-words [overflow-wrap:anywhere] ${block.canceled ? 'line-through' : ''}`}
                    style={{
                      display: '-webkit-box',
                      WebkitBoxOrient: 'vertical',
                      WebkitLineClamp: linesThatFit(blockPx - 2),
                      overflow: 'hidden',
                    }}
                  >
                    {block.title}
                    <span className="sr-only">
                      , {block.when}
                      {block.canceled ? ', canceled' : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {day.more.map((more) => (
            <li
              key={more.top}
              className="absolute right-0 z-[1] -translate-y-1/2"
              style={{ top: `${more.top * 100}%` }}
            >
              <button
                type="button"
                onClick={() => setOpen('all')}
                className="rounded-full bg-gray-900 px-1.5 text-[11px] leading-4 font-semibold text-white hover:bg-gray-700 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-white"
              >
                +{more.count}
                <span className="sr-only"> more at the same time</span>
              </button>
            </li>
          ))}
        </ul>
        {now !== null ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 left-10 z-[2] flex -translate-y-1/2 items-center"
            style={{ top: `${now * 100}%` }}
          >
            <span className="h-2 w-2 rounded-full bg-red-500" />
            <span className="h-px flex-1 bg-red-500" />
          </div>
        ) : null}
      </div>

      {open !== null ? (
        <Modal title="Your day" onClose={() => setOpen(null)} size="sm">
          <ol className="space-y-3">
            {day.all.map((entry) => {
              const picked = `${entry.when}|${entry.title}` === open;
              return (
                <li
                  key={`${entry.when}|${entry.title}`}
                  aria-current={picked ? 'true' : undefined}
                  className={
                    picked
                      ? '-mx-2 rounded-lg bg-blue-50 px-2 py-1.5 dark:bg-blue-900/40'
                      : undefined
                  }
                >
                  <span className="block text-sm text-gray-600 tabular-nums dark:text-gray-400">
                    {entry.when}
                  </span>
                  <span
                    className={`block font-medium break-words ${entry.canceled ? 'line-through opacity-60' : ''}`}
                  >
                    {entry.title}
                    {entry.canceled ? <span className="sr-only"> (canceled)</span> : null}
                  </span>
                </li>
              );
            })}
          </ol>
        </Modal>
      ) : null}
    </section>
  );
}
