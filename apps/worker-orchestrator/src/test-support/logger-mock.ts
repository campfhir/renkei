/**
 * why: stands in for src/logger.ts under Jest (moduleNameMapper). The real
 * module imports the bored-logs Postgres adapter, which reaches ESM-only
 * kysely helpers jest cannot parse.
 *
 * why: warn/error calls are recorded so a test can assert on the sentence
 * a failure produces. The interpolator leaves an unresolved
 * `{placeholder}` in the message instead of throwing, a defect only the
 * rendered text reveals, and one that shipped unnoticed because no test
 * could see it.
 */

export interface RecordedLog {
  level: 'warn' | 'error';
  template: string;
  attrs: Record<string, unknown>;
}

const recorded: RecordedLog[] = [];

/** invariant: every warn/error since the last reset, oldest first. */
export function recordedLogs(): RecordedLog[] {
  return recorded;
}

export function resetRecordedLogs(): void {
  recorded.length = 0;
}

/**
 * invariant: renders as bored-logs' `interpolate` does, `{key}` left alone
 * when its attribute is missing, so a test that passes here would pass in
 * production.
 */
export function renderLog(entry: RecordedLog): string {
  return entry.template.replace(/\{([\w$]+)\}/g, (whole, key: string) => {
    const value = entry.attrs[key];
    if (value === undefined) return whole;
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

const noop = (): void => undefined;

const capture =
  (level: 'warn' | 'error') =>
  (template: string, attrs: Record<string, unknown> = {}): void => {
    recorded.push({ level, template, attrs });
  };

export const logger = {
  flush: (): Promise<void> => Promise.resolve(),
  critical: noop,
  error: capture('error'),
  warn: capture('warn'),
  info: noop,
  http: noop,
  verbose: noop,
  cache: noop,
  request: noop,
  response: noop,
  sql: noop,
  debug: noop,
};

export function attachPersistentLogging(): void {}
