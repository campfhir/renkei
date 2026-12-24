'use client';

/**
 * The small pieces the Projects screens share: how a project is going
 * and how far along a deliverable is, as badges; a plan's progress as a
 * bar; and the people on a project as a row of faces.
 */

import PersonFace from '@/components/person-face';
import { Badge, chipClass, type BadgeTone } from '@renkei/ui';
import { HEALTH_LABEL, type Health, type MemberView } from '@/lib/projects/plan';
import { RISK_LEVEL_LABEL, riskLevel, type RiskLevel, type RiskView } from '@/lib/projects/risks';
import { STATUS_LABEL, type DeliverableStatus } from '@/lib/projects/roles';

const HEALTH_TONE: Record<Health, BadgeTone> = {
  planning: 'neutral',
  on_track: 'green',
  needs_attention: 'amber',
  done: 'blue',
  completed: 'green',
  cancelled: 'neutral',
};

const CHOSEN =
  'border-blue-600 bg-blue-50 font-medium text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300';

/** A chip that is one of a few choices: how it reads while it is the one chosen. */
export const choiceChip = (chosen: boolean): string =>
  chosen ? `${chipClass()} ${CHOSEN}` : chipClass();

const LEVEL_TONE: Record<RiskLevel, BadgeTone> = { high: 'red', medium: 'amber', low: 'neutral' };

/** A risk's level, read off how bad and how likely it is. */
export function RiskLevelBadge({ risk }: { risk: Pick<RiskView, 'severity' | 'likelihood'> }) {
  const level = riskLevel(risk.severity, risk.likelihood);
  return <Badge tone={LEVEL_TONE[level]}>{RISK_LEVEL_LABEL[level]}</Badge>;
}

export function HealthBadge({ health }: { health: Health }) {
  return <Badge tone={HEALTH_TONE[health]}>{HEALTH_LABEL[health]}</Badge>;
}

const STATUS_TONE: Record<DeliverableStatus, BadgeTone> = {
  not_started: 'neutral',
  in_progress: 'blue',
  blocked: 'red',
  in_review: 'amber',
  done: 'green',
};

export function StatusBadge({ status }: { status: DeliverableStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

/** How far along, 0 to 1, as a bar; `label` is what a screen reader hears. */
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(value * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800"
    >
      <div className="h-full rounded-full bg-blue-600" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** The first few people on a project, overlapping, as decoration beside their count. */
export function Faces({ members, most = 5 }: { members: MemberView[]; most?: number }) {
  return (
    <span className="flex -space-x-1">
      {members.slice(0, most).map((member) => (
        <PersonFace
          key={member.subject}
          subject={member.subject}
          name={member.name}
          size="sm"
          className="ring-2 ring-white dark:ring-gray-950"
        />
      ))}
    </span>
  );
}
