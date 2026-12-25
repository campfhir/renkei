'use client';

/**
 * The plan as a timeline on a project's Overview: a bar for each
 * milestone from where the one before it ends to its own day, and, when
 * asked, one for each deliverable under it. A milestone and its
 * deliverables share a colour; a bar is filled as far as its work is
 * done; a row that is blocked, late or at risk is washed and marked. The
 * pointer over a row, or the keyboard on its bar, opens a card that says
 * more. Where a bar sits and what a row is marked for are
 * lib/projects/timeline.ts's.
 */

import { useEffect, useId, useState } from 'react';
import CoachTarget from '@/components/coach-marks/anchor';
import { Icon, ICONS } from '@/components/icons';
import { Badge, Card, menuClass, phaseBgClass, type BadgeTone } from '@renkei/ui';
import { shortDay, type ProjectView } from '@/lib/projects/plan';
import {
  BAR_FLAG_LABEL,
  BAR_STATUS_LABEL,
  riskLine,
  tickLabel,
  timeline,
  type BarFlag,
  type TimelineRow,
} from '@/lib/projects/timeline';
import { choiceChip } from './choice-chip';

const FLAG: Record<BarFlag, { wash: string; ink: string; icon: string; tone: BadgeTone }> = {
  blocked: {
    wash: 'bg-red-50 dark:bg-red-950',
    ink: 'text-red-600 dark:text-red-400',
    icon: ICONS.ban,
    tone: 'red',
  },
  late: {
    wash: 'bg-red-50 dark:bg-red-950',
    ink: 'text-red-600 dark:text-red-400',
    icon: ICONS.warning,
    tone: 'red',
  },
  at_risk: {
    wash: 'bg-amber-50 dark:bg-amber-950',
    ink: 'text-amber-600 dark:text-amber-400',
    icon: ICONS.warning,
    tone: 'amber',
  },
};

const percent = (part: number): string => `${(part * 100).toFixed(2)}%`;
const GRID = 'grid grid-cols-[minmax(5rem,11rem)_minmax(0,1fr)] items-center gap-x-3';
/** A row's name stays where it is while the chart is scrolled under it on a narrow screen, on the row's own colour. */
const NAME = 'sticky left-0 z-10 -my-1 flex min-w-0 items-center gap-1.5 py-1 pl-2 text-sm';
const PLAIN = 'bg-white dark:bg-gray-950';
const LINK = 'font-medium text-blue-600 hover:underline dark:text-blue-400';
const keyOf = (row: TimelineRow): string => `${row.kind}-${row.id}`;

const CARD_WIDTH = 288;
const CARD_ROOM = 220;

/** Where a row's card goes: under the row, or over it near the foot of the window. */
interface Shown {
  key: string;
  left: number;
  top: number | null;
  bottom: number | null;
}

function placeBy(key: string, row: Element): Shown {
  const box = row.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.left, window.innerWidth - CARD_WIDTH - 8));
  return box.bottom + CARD_ROOM > window.innerHeight
    ? { key, left, top: null, bottom: window.innerHeight - box.top + 4 }
    : { key, left, top: box.bottom + 4, bottom: null };
}

export default function TimelineCard({
  project,
  today,
  onColour,
}: {
  project: ProjectView;
  today: string;
  /** Opens the colour of a milestone to be changed; absent for someone who may not change the plan. */
  onColour?: (row: TimelineRow) => void;
}) {
  const [deliverables, setDeliverables] = useState(false);
  const [all, setAll] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const cardId = useId();
  const chart = timeline(project, today, { deliverables, all });

  // The card is placed by where its row was; once the page moves, it goes.
  const open = shown !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setShown(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  if (!chart) return null;
  const about = chart.rows.find((row) => keyOf(row) === shown?.key) ?? null;
  return (
    <CoachTarget name="project-timeline">
      <Card
        padding="lg"
        title="Timeline"
        role="region"
        aria-label="Timeline"
        actions={
          <span className="flex gap-2">
            <button
              type="button"
              aria-pressed={!deliverables}
              className={choiceChip(!deliverables)}
              onClick={() => setDeliverables(false)}
            >
              Milestones
            </button>
            <button
              type="button"
              aria-pressed={deliverables}
              className={choiceChip(deliverables)}
              onClick={() => setDeliverables(true)}
            >
              With deliverables
            </button>
          </span>
        }
      >
        <div className="overflow-x-auto">
          <div className="min-w-[28rem]">
            <div className={`${GRID} pr-2`} aria-hidden="true">
              <span className={`${NAME} ${PLAIN} h-5`} />
              <div className="relative h-5 text-xs text-gray-500">
                {chart.ticks.map((tick) => (
                  <span
                    key={tick.day}
                    className="absolute whitespace-nowrap"
                    style={{ left: percent(tick.left) }}
                  >
                    {tickLabel(tick.day, chart)}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative">
              <ul className="space-y-0.5">
                {chart.rows.map((row) => {
                  const key = keyOf(row);
                  const colour = phaseBgClass(row.series);
                  return (
                    <li
                      key={key}
                      className={`${GRID} rounded-md py-1 pr-2 ${row.flag ? FLAG[row.flag].wash : ''}`}
                      // On a move, not only on the way in: the pointer may already be on the row
                      // when a dialog over it closes, or the page stops moving under it.
                      onMouseMove={(event) => {
                        if (shown?.key !== key) setShown(placeBy(key, event.currentTarget));
                      }}
                      onMouseLeave={() => setShown(null)}
                    >
                      <span
                        className={`${NAME} ${row.flag ? FLAG[row.flag].wash : PLAIN} ${row.kind === 'milestone' ? 'font-medium' : 'pl-5 text-gray-600 dark:text-gray-400'}`}
                      >
                        {row.kind !== 'milestone' ? null : onColour ? (
                          <button
                            type="button"
                            aria-label={`Colour of ${row.name}`}
                            onClick={() => onColour(row)}
                            className={`h-3 w-3 shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${colour}`}
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className={`h-3 w-3 shrink-0 rounded-sm ${colour}`}
                          />
                        )}
                        <span className="truncate">{row.name}</span>
                        {row.flag ? (
                          <Icon
                            path={FLAG[row.flag].icon}
                            className={`h-4 w-4 shrink-0 ${FLAG[row.flag].ink}`}
                          />
                        ) : null}
                      </span>
                      <div className="relative h-5 rounded-sm bg-gray-100 dark:bg-gray-900">
                        <button
                          type="button"
                          aria-label={`${row.name}: ${shortDay(row.start, today)} to ${shortDay(row.end, today)}, ${(row.flag ? BAR_FLAG_LABEL[row.flag] : BAR_STATUS_LABEL[row.status]).toLowerCase()}`}
                          aria-describedby={shown?.key === key ? cardId : undefined}
                          className={`absolute overflow-hidden rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${row.kind === 'milestone' ? 'inset-y-0.5' : 'inset-y-1.5'}`}
                          style={{ left: percent(row.left), width: percent(row.width) }}
                          onFocus={(event) =>
                            setShown(
                              placeBy(key, event.currentTarget.closest('li') ?? event.currentTarget)
                            )
                          }
                          onBlur={() => setShown(null)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') setShown(null);
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className={`absolute inset-0 opacity-30 ${colour}`}
                          />
                          <span
                            aria-hidden="true"
                            className={`absolute inset-y-0 left-0 ${colour}`}
                            style={{ width: percent(row.filled) }}
                          />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {chart.today !== null ? (
                // Today is one line down the whole chart, over every row and under their names.
                <div
                  aria-hidden="true"
                  className={`${GRID} pointer-events-none absolute inset-0 pr-2`}
                >
                  <span />
                  <div className="relative self-stretch">
                    <span
                      data-today
                      className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-amber-500 dark:bg-amber-400"
                      style={{ left: percent(chart.today) }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
        {chart.hidden > 0 || all || chart.undated.length > 0 ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
            {chart.hidden > 0 ? (
              <button type="button" className={LINK} onClick={() => setAll(true)}>
                Show all{' '}
                {chart.hidden + chart.rows.filter((row) => row.kind === 'milestone').length}{' '}
                milestones
              </button>
            ) : all ? (
              <button type="button" className={LINK} onClick={() => setAll(false)}>
                Only what is under way
              </button>
            ) : null}
            {chart.undated.length > 0 ? <span>{chart.undated.length} without a date</span> : null}
          </p>
        ) : null}
        {about && shown ? (
          <div
            id={cardId}
            role="tooltip"
            className={`pointer-events-none fixed z-30 space-y-1.5 p-3 text-sm ${menuClass()}`}
            style={{
              width: CARD_WIDTH,
              left: shown.left,
              ...(shown.top === null ? { bottom: shown.bottom ?? 0 } : { top: shown.top }),
            }}
          >
            <p className="flex items-start justify-between gap-2">
              <span className="font-medium">{about.name}</span>
              <Badge tone={about.flag ? FLAG[about.flag].tone : 'neutral'} size="xs">
                {about.flag ? BAR_FLAG_LABEL[about.flag] : BAR_STATUS_LABEL[about.status]}
              </Badge>
            </p>
            <p className="text-gray-600 dark:text-gray-400">
              {shortDay(about.start, today)} to {shortDay(about.end, today)}
              {about.daysLate > 0
                ? ` · ${about.daysLate} ${about.daysLate === 1 ? 'day' : 'days'} late`
                : ''}
            </p>
            {about.owner || about.progress ? (
              <p className="text-gray-600 dark:text-gray-400">
                {[about.owner, about.progress].filter(Boolean).join(' · ')}
              </p>
            ) : null}
            {about.blockers.length > 0 ? (
              <ul className="space-y-0.5">
                {about.blockers.map((blocker) => (
                  <li key={blocker} className="flex gap-1.5">
                    <Icon
                      path={ICONS.ban}
                      className={`mt-0.5 h-4 w-4 shrink-0 ${FLAG.blocked.ink}`}
                    />
                    <span>{blocker}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {about.risks.length > 0 ? (
              <ul className="space-y-0.5">
                {about.risks.map((risk) => (
                  <li key={risk.id} className="flex gap-1.5">
                    <Icon
                      path={ICONS.warning}
                      className={`mt-0.5 h-4 w-4 shrink-0 ${risk.level === 'low' ? 'text-gray-400' : FLAG.at_risk.ink}`}
                    />
                    <span>{riskLine(risk)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Card>
    </CoachTarget>
  );
}
