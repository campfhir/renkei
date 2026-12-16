/**
 * why: dates included, because the schedule editor's live next-run preview
 * computes client-side with the same function the server uses, so it needs
 * the real blackout dates, not just names. The agent builder has its own copy
 * of this query (apps/web/lib/agents/builder-data.ts).
 */

import { getDataStore } from '@renkei/db';
import { isBlackoutEntry, type BlackoutEntry } from '@renkei/agents';

export interface CalendarOption {
  id: string;
  name: string;
  dates: BlackoutEntry[];
}

export async function loadCalendarOptions(): Promise<CalendarOption[]> {
  const rows = await getDataStore().scheduleCalendars.list();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    dates: Array.isArray(row.dates) ? row.dates.filter(isBlackoutEntry) : [],
  }));
}
