/**
 * The follow-up a flag can carry, as the single-message tool and the bulk
 * job's flag action both take it. What the fields become on the wire is
 * followUpPatch (@renkei/connector-microsoft).
 */

import { z } from 'zod';

export const FOLLOW_UP_DATES_HINT =
  'Dates are YYYY-MM-DD (or YYYY-MM-DDTHH:mm) in `timezone`; pass the person’s own timezone, ' +
  'or a date lands on the day before or after for them. Give one date and it stands for both. ' +
  'Resolve "next Friday" with resolve_date first.';

export const followUpFields = {
  startDate: z
    .string()
    .describe('flagged only: when the follow-up starts (default: the due date)')
    .optional(),
  dueDate: z.string().describe('flagged only: when the follow-up is due').optional(),
  timezone: z
    .string()
    .describe('IANA timezone for startDate/dueDate (default UTC, e.g. America/Chicago)')
    .optional(),
  reminderAt: z
    .string()
    .describe(
      'flagged only: remind the person at this moment — ISO 8601 WITH a UTC offset or "Z", ' +
        'e.g. 2026-11-02T09:00:00-05:00'
    )
    .optional(),
};
