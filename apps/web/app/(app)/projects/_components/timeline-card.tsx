'use client';

/**
 * The plan as a timeline on a project's Overview: a bar for each
 * milestone from where the one before it ends to its own day, and, when
 * asked, one for each deliverable under it. Where a bar sits and what
 * colour it takes are lib/projects/timeline.ts's.
 */

import { useState } from 'react';
import CoachTarget from '@/components/coach-marks/anchor';
import { Card } from '@renkei/ui';
import { shortDay, type ProjectView } from '@/lib/projects/plan';
import { BAR_TONE_LABEL, tickLabel, timeline, type BarTone } from '@/lib/projects/timeline';
import { choiceChip } from './choice-chip';

const BAR: Record<BarTone, string> = {
  done: 'bg-green-600 dark:bg-green-500',
  under_way: 'bg-blue-600 dark:bg-blue-500',
  late: 'bg-red-600 dark:bg-red-500',
  not_started: 'bg-gray-400 dark:bg-gray-600',
};

const TONES: BarTone[] = ['done', 'under_way', 'late', 'not_started'];
const percent = (part: number): string => `${(part * 100).toFixed(2)}%`;
const GRID = 'grid grid-cols-[minmax(5rem,11rem)_minmax(0,1fr)] items-center gap-x-3';

export default function TimelineCard({ project, today }: { project: ProjectView; today: string }) {
  const [deliverables, setDeliverables] = useState(false);
  const chart = timeline(project, today, { deliverables });
  if (!chart) return null;
  const toned = TONES.filter((tone) => chart.rows.some((row) => row.tone === tone));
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
            <div className={GRID} aria-hidden="true">
              <span />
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
            <ul className="relative space-y-1.5">
              {chart.rows.map((row) => (
                <li key={`${row.kind}-${row.id}`} className={GRID}>
                  <span
                    className={`truncate text-sm ${row.kind === 'milestone' ? 'font-medium' : 'pl-3 text-gray-600 dark:text-gray-400'}`}
                  >
                    {row.name}
                  </span>
                  <div className="relative h-5 rounded-sm bg-gray-100 dark:bg-gray-900">
                    {chart.today !== null ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 w-px bg-gray-900 dark:bg-gray-100"
                        style={{ left: percent(chart.today) }}
                      />
                    ) : null}
                    <span
                      role="img"
                      aria-label={`${row.name}: ${shortDay(row.start, today)} to ${shortDay(row.end, today)}, ${BAR_TONE_LABEL[row.tone].toLowerCase()}`}
                      className={`absolute rounded-sm ${BAR[row.tone]} ${row.kind === 'milestone' ? 'inset-y-0.5' : 'inset-y-1.5'}`}
                      style={{ left: percent(row.left), width: percent(row.width) }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
          {toned.map((tone) => (
            <span key={tone} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2 w-2 rounded-sm ${BAR[tone]}`} />
              {BAR_TONE_LABEL[tone]}
            </span>
          ))}
          {chart.undated.length > 0 ? <span>{chart.undated.length} without a date</span> : null}
        </p>
      </Card>
    </CoachTarget>
  );
}
