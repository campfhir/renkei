/**
 * invariant: a schedule is the recurring recipe each firing turns into an
 * ordinary batch job. `config` and `scheduleConfig` come back as stored; the
 * callers parse them, and compute `nextRunAt` themselves.
 */
export interface BatchJobScheduleRecord {
  id: string;
  subject: string;
  name: string;
  kind: string;
  config: unknown;
  scheduleConfig: unknown;
  enabled: boolean;
  nextRunAt: Date | null;
  lastFiredAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

export interface NewBatchJobSchedule {
  /** invariant: generated when left out. */
  id?: string;
  subject: string;
  name: string;
  kind: string;
  config: unknown;
  scheduleConfig: unknown;
  nextRunAt: Date | null;
}

/** invariant: a field left out keeps its value. */
export interface BatchJobSchedulePatch {
  name?: string;
  config?: unknown;
  scheduleConfig?: unknown;
  nextRunAt?: Date | null;
  enabled?: boolean;
}

/**
 * invariant: names are unique across the organization: a clashing create or
 * rename rejects with code 23505 and constraint `batch_job_schedules_name`.
 */
export interface BatchJobScheduleStore {
  create(schedule: NewBatchJobSchedule): Promise<BatchJobScheduleRecord>;
  get(scheduleId: string): Promise<BatchJobScheduleRecord | undefined>;
  /** invariant: by name (ties by id). */
  list(subject: string): Promise<BatchJobScheduleRecord[]>;
  /**
   * invariant: resolves to the schedule as it now stands, or undefined when
   * there is none with that id.
   */
  update(
    scheduleId: string,
    patch: BatchJobSchedulePatch
  ): Promise<BatchJobScheduleRecord | undefined>;
  /** invariant: batches it spawned stay, their schedule link cleared. */
  delete(scheduleId: string): Promise<boolean>;
  /** invariant: `dates` as stored; undefined when there is no such calendar. */
  calendarDates(calendarId: string): Promise<unknown>;
  /**
   * invariant: due is by the database's clock. Enabled schedules only, whoever
   * owns them, soonest first (ties by id), at most `limit`.
   */
  listDue(limit: number): Promise<BatchJobScheduleRecord[]>;
  /**
   * why: the optimistic lock of a firing. `nextRunAt` moves to `next` only
   * while it is still `observed`, so one sweep replica gets true.
   */
  advance(scheduleId: string, observed: Date, next: Date): Promise<boolean>;

  clearError(scheduleId: string): Promise<void>;

  recordError(scheduleId: string, message: string, options?: { disable?: boolean }): Promise<void>;
}
