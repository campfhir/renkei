/**
 * A task's name: a few plain words a person reads in a list ("Reply to
 * Acme about the invoice"), stored in the clear beside the run
 * (`agent_runs.title`). What a task was asked and what it answered are
 * sealed with its owner's key; its name is not, by the owner's decision,
 * so a list can show it without a key and an operator's queue shows it
 * too.
 *
 * A task is named once. Whoever starts it may say the name outright;
 * otherwise it is read here from what the task was started with: what a
 * person asked in a chat, an email's subject, a meeting's topic. A task
 * started by hand or by a schedule carries nothing to name it by, and the
 * agent names it when it finishes (finish_run's `title`). Until then, and
 * for every task from before names, screens say how the task reached the
 * agent.
 *
 * Pure: no store, no clock. The web app and the workers share it.
 */

import { isRecord } from '@renkei/guards';

/** The longest name kept; a longer one is cut at a word and ends with "…". */
export const TASK_TITLE_MAX_CHARS = 80;

/**
 * Text as a task's name: its first line that says something, on one line
 * with runs of white space made one space, cut to TASK_TITLE_MAX_CHARS at
 * a word where there is one. Null when there is nothing to show (not a
 * string, or only white space).
 */
export function cleanTaskTitle(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const line = text
    .split(/\r?\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .find((part) => part !== '');
  if (!line) return null;
  if (line.length <= TASK_TITLE_MAX_CHARS) return line;
  // Room for the "…", then back to the last whole word. One very long word
  // (a pasted address) has no such place and is cut where the room ends.
  const room = line.slice(0, TASK_TITLE_MAX_CHARS - 1);
  const endsOnWord = line[room.length] === ' ';
  const lastSpace = room.lastIndexOf(' ');
  const kept = endsOnWord || lastSpace <= 0 ? room : room.slice(0, lastSpace);
  return `${kept.replace(/[\s,;:.\-–—]+$/, '')}…`;
}

/** The first of these fields of the payload that makes a name. */
function firstNamed(payload: Record<string, unknown>, fields: readonly string[]): string | null {
  for (const field of fields) {
    const title = cleanTaskTitle(payload[field]);
    if (title) return title;
  }
  return null;
}

/**
 * The fields of an event's or an API call's payload that name it, in the
 * order they are tried: an email's `subject` (microsoft/mail.received), a
 * meeting's `topic` (the two Zoom events), then whatever a caller's own
 * payload calls its name.
 */
const EVENT_NAME_FIELDS = ['subject', 'topic', 'title', 'name'] as const;
const API_NAME_FIELDS = ['title', 'subject', 'name'] as const;

export interface TaskTitleInput {
  /** How the run is started (`agent_runs.trigger_kind`). */
  triggerKind: string;
  /** What the run is started with: the `trigger.*` values, before they are stored. */
  initialState?: unknown;
}

/**
 * The name a new task gets when its caller gives none, or null when what
 * it was started with does not name it:
 *
 *   - asked in a chat: the first line of what was asked (`message`,
 *     apps/web/lib/chat/agent-asks.ts);
 *   - handed over by another agent outside a chat: the first line of the
 *     task it was handed (`task`, apps/worker-agents/src/teammates.ts). An agent
 *     chained after another gets only the finished agent's summary, which
 *     names the other task, not this one: null;
 *   - an event: the email's subject or the meeting's topic, else a
 *     `title` or `name` the payload carries;
 *   - an API call: a `title`, `subject` or `name` in the caller's body;
 *   - by hand or on a schedule: null.
 */
export function taskTitleOf(input: TaskTitleInput): string | null {
  const state = input.initialState;
  if (!isRecord(state)) return null;
  switch (input.triggerKind) {
    case 'chat':
      return cleanTaskTitle(state.message);
    case 'agent':
      return cleanTaskTitle(state.task);
    case 'event':
      return firstNamed(state, EVENT_NAME_FIELDS);
    case 'api':
      return firstNamed(state, API_NAME_FIELDS);
    default:
      return null;
  }
}
