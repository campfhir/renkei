/**
 * why: a field existing on a site does not mean it can be written on this
 * issue. Jira refuses a field that is not on the project's create or edit
 * screen, one the caller cannot edit, or timetracking when time tracking is
 * switched off, and it refuses the whole request, so one unavailable field
 * takes the summary and the assignee down with it. A planning session's
 * decisions are worth more than the guarantee that they all land in the right
 * column, so a write degrades: the fields Jira names as refused are dropped
 * and the request goes again, until what remains is accepted or nothing
 * droppable is left. What could not be written is recorded as a comment on
 * the issue, so the value survives in a form a person can act on.
 *
 * invariant: the mandatory fields (a project, a type, a summary) are never
 * dropped. An issue that cannot be identified is not worth creating.
 */

import { isRecord } from '@renkei/guards';

export interface FieldWritePlan {
  /** invariant: sent on every attempt. A failure here is a real failure. */
  required: Record<string, unknown>;
  /** invariant: dropped if Jira names them, keyed by field id. */
  optional: Record<string, unknown>;
  /** example: field id -> `Story Points → 5`, for the reply and the comment. */
  labels: Record<string, string>;
  /**
   * why: field id -> "Valid options: …", appended to a refusal's reason so
   * the caller's retry knows what the field would have accepted.
   */
  hints?: Record<string, string>;
}

export interface UnwrittenField {
  label: string;
  reason: string;
}

export interface FieldWriteOutcome<T> {
  /** invariant: null when nothing was sent, because everything sendable was refused. */
  result: T | null;
  sent: boolean;
  /** invariant: fields Jira refused, in the order they were dropped. */
  dropped: UnwrittenField[];
  /** invariant: how many requests were made. One means nothing was refused. */
  attempts: number;
}

/**
 * why: structural rather than an instanceof check, so this works on a
 * JiraApiError without importing it (that import would be circular) and on
 * anything else carrying the same shape.
 */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  if (!isRecord(error) || !isRecord(error.fieldErrors)) return {};

  const errors: Record<string, string> = {};
  for (const [field, message] of Object.entries(error.fieldErrors)) {
    errors[field] = String(message);
  }
  return errors;
}

/**
 * vendor: Jira sometimes reports a rejected field only in `errorMessages`
 * prose ("Field 'customfield_10016' cannot be set") with no `errors` map to
 * read, so this falls back to looking for the field id in the message.
 */
export function refusedFields(error: unknown, optional: Record<string, unknown>): string[] {
  const keys = Object.keys(optional);
  if (keys.length === 0) return [];

  const named = fieldErrorsOf(error);
  const blamed = keys.filter((key) => key in named);
  if (blamed.length > 0) return blamed;

  const message = isRecord(error) && typeof error.message === 'string' ? error.message : '';
  if (message === '') return [];
  return keys.filter((key) => blamedInMessage(message, key));
}

/**
 * why: a bare substring test is not safe here. The built-in ids are ordinary
 * words, so "you do not have permission to edit the summary" would look like
 * a refusal of `summary` and drop it. Jira quotes the field when it names one
 * (Field 'customfield_10016' cannot be set), so a quoted hit counts, and
 * otherwise only a customfield id, which cannot appear in prose by accident.
 */
function blamedInMessage(message: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`['"\`\\[]${escaped}['"\`\\]]`).test(message)) return true;
  return key.startsWith('customfield_') && message.includes(key);
}

/**
 * invariant: terminates because every retry removes at least one field from
 * `optional`. An error that blames nothing droppable is rethrown rather than
 * retried, so a request that fails on a required field fails once.
 */
export async function writeWithFieldFallback<T>(
  plan: FieldWritePlan,
  send: (fields: Record<string, unknown>) => Promise<T>
): Promise<FieldWriteOutcome<T>> {
  const optional = { ...plan.optional };
  const dropped: UnwrittenField[] = [];
  let attempts = 0;

  for (;;) {
    // why: everything sendable has been refused. An update with no fields left is a
    // request Jira would reject anyway, so it is not worth making.
    if (Object.keys(plan.required).length === 0 && Object.keys(optional).length === 0) {
      return { result: null, sent: false, dropped, attempts };
    }

    attempts += 1;
    try {
      const result = await send({ ...plan.required, ...optional });
      return { result, sent: true, dropped, attempts };
    } catch (error) {
      const refused = refusedFields(error, optional);
      if (refused.length === 0) throw error;

      const named = fieldErrorsOf(error);
      for (const field of refused) {
        const hint = plan.hints?.[field];
        const reason = named[field] ?? 'refused by Jira';
        dropped.push({
          label: plan.labels[field] ?? field,
          reason: hint ? `${reason} — ${hint}` : reason,
        });
        delete optional[field];
      }
    }
  }
}

/**
 * why: phrased for whoever opens the issue next, not for the tool that gave
 * up. It says what the value was and why it is not in its field, which is
 * what someone needs in order to set it by hand or fix the screen
 * configuration.
 */
export function unwrittenFieldsComment(unwritten: readonly UnwrittenField[]): string {
  return [
    'These values were agreed but could not be written to their fields:',
    '',
    ...unwritten.map((field) => `- **${field.label}** — ${field.reason}`),
    '',
    '_Recorded here so the value is not lost. Set them by hand, or add the field to this' +
      " project's screen and try again._",
  ].join('\n');
}
