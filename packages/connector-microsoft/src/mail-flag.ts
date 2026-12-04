/**
 * A message's follow-up flag as Graph takes it: the flag state, and for a
 * flagged message the dates Outlook's follow-up list sorts by and an
 * optional reminder. Shared by the single-message tool and the bulk job's
 * worker so the two cannot disagree about what a "flag" request means.
 *
 * Graph's rules, kept here: dates only go on a flagged message, a due date
 * needs a start date, and the start cannot be after the due date. A
 * reminder is not part of Graph's flag at all; Outlook keeps it in three
 * named MAPI properties on the message (set, time, signal time).
 */

import { asRecord, isString } from '@renkei/guards';

export type FlagStatus = 'flagged' | 'complete' | 'notFlagged';

export interface FollowUpInput {
  status: string;
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm[:ss]`, wall time in `timezone`. */
  startDate?: string;
  dueDate?: string;
  /** IANA timezone the dates are in (default UTC). */
  timezone?: string;
  /** ISO-8601 instant with an offset or "Z". */
  reminderAt?: string;
}

export interface FollowUpPatch {
  flag: {
    flagStatus: FlagStatus;
    startDateTime?: { dateTime: string; timeZone: string };
    dueDateTime?: { dateTime: string; timeZone: string };
  };
  singleValueExtendedProperties?: { id: string; value: string }[];
}

const PSETID_COMMON = '{00062008-0000-0000-C000-000000000046}';
/** PidLidReminderSet, PidLidReminderTime and PidLidReminderSignalTime. */
const REMINDER_SET = `Boolean ${PSETID_COMMON} Id 0x8503`;
const REMINDER_TIME = `SystemTime ${PSETID_COMMON} Id 0x8502`;
const REMINDER_SIGNAL_TIME = `SystemTime ${PSETID_COMMON} Id 0x8560`;

const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2}))?)?$/;

function isFlagStatus(value: string): value is FlagStatus {
  return value === 'flagged' || value === 'complete' || value === 'notFlagged';
}

/** A date or local date-time as Graph's `dateTime`, or null when it is neither. */
function localDateTime(value: string): string | null {
  const match = LOCAL_TIME.exec(value.trim());
  if (!match) return null;
  const normal = `${match[1]}T${match[2] ?? '00:00'}:${match[3] ?? '00'}`;
  return Number.isNaN(Date.parse(`${normal}Z`)) ? null : normal;
}

export function followUpPatch(
  input: FollowUpInput
): { ok: true; patch: FollowUpPatch } | { ok: false; error: string } {
  if (!isFlagStatus(input.status)) {
    return { ok: false, error: 'status must be "flagged", "complete" or "notFlagged".' };
  }
  const startRaw = input.startDate?.trim() ?? '';
  const dueRaw = input.dueDate?.trim() ?? '';
  const reminderRaw = input.reminderAt?.trim() ?? '';

  if (input.status !== 'flagged') {
    if (startRaw || dueRaw || reminderRaw) {
      return {
        ok: false,
        error: 'startDate, dueDate and reminderAt only go with status "flagged".',
      };
    }
    return { ok: true, patch: { flag: { flagStatus: input.status } } };
  }

  const patch: FollowUpPatch = { flag: { flagStatus: 'flagged' } };

  if (startRaw || dueRaw) {
    // Graph refuses a due date with no start; one date given stands for both.
    const start = localDateTime(startRaw || dueRaw);
    const due = localDateTime(dueRaw || startRaw);
    if (!start) return { ok: false, error: `startDate "${startRaw}" is not a date.` };
    if (!due) return { ok: false, error: `dueDate "${dueRaw}" is not a date.` };
    if (start > due) return { ok: false, error: 'startDate cannot be after dueDate.' };
    const timeZone = input.timezone?.trim() || 'UTC';
    patch.flag.startDateTime = { dateTime: start, timeZone };
    patch.flag.dueDateTime = { dateTime: due, timeZone };
  }

  if (reminderRaw) {
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(reminderRaw)) {
      return {
        ok: false,
        error: 'reminderAt needs a UTC offset or "Z" (e.g. 2026-11-02T09:00:00-05:00).',
      };
    }
    const time = Date.parse(reminderRaw);
    if (Number.isNaN(time)) {
      return { ok: false, error: `reminderAt "${reminderRaw}" is not a valid timestamp.` };
    }
    const at = new Date(time).toISOString();
    patch.singleValueExtendedProperties = [
      { id: REMINDER_SET, value: 'true' },
      { id: REMINDER_TIME, value: at },
      { id: REMINDER_SIGNAL_TIME, value: at },
    ];
  }

  return { ok: true, patch };
}

/** "flagged, due 2026-12-10" — a message's flag as a tool's answer shows it. */
export function describeFlag(flag: unknown): string {
  const record = asRecord(flag);
  const status = isString(record.flagStatus) ? record.flagStatus : '';
  if (!status || status === 'notFlagged') return '';
  const day = (value: unknown): string => {
    const dateTime = asRecord(value).dateTime;
    return isString(dateTime) ? dateTime.slice(0, 10) : '';
  };
  const start = day(record.startDateTime);
  const due = day(record.dueDateTime);
  const completed = day(record.completedDateTime);
  return [
    status,
    status === 'flagged' && start && start !== due ? `start ${start}` : '',
    status === 'flagged' && due ? `due ${due}` : '',
    status === 'complete' && completed ? `completed ${completed}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}
