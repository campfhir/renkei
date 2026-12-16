/**
 * invariant: a calendar is a named set of blackout dates that agent and
 * batch-job schedules can opt into.
 */
export interface ScheduleCalendarRecord {
  id: string;
  name: string;
  /** invariant: the jsonb as stored. The caller validates its entries. */
  dates: unknown;
  updatedAt: Date;
}

export interface ScheduleCalendarStore {
  /** invariant: by name, ties by id. */
  list(): Promise<ScheduleCalendarRecord[]>;
  /** invariant: a name in use changes nothing. */
  create(calendar: {
    id: string;
    name: string;
    dates: unknown[];
  }): Promise<'created' | 'duplicate'>;

  update(
    id: string,
    calendar: { name: string; dates: unknown[] }
  ): Promise<'updated' | 'not-found' | 'duplicate'>;
  /** invariant: false when there was no such calendar. */
  delete(id: string): Promise<boolean>;
  find(id: string): Promise<ScheduleCalendarRecord | null>;
}
