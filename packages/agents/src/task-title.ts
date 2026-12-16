/**
 * security: a task's name is stored in the clear beside the run
 * (`agent_runs.title`). What a task was asked and what it answered are
 * sealed with its owner's key; its name is not, by the owner's decision,
 * so a list can show it without a key and an operator's queue shows it
 * too.
 *
 * invariant: a task is named once. Whoever starts it may say the name
 * outright; otherwise it is read here from what the task was started with.
 * A task started by hand or by a schedule carries nothing to name it by,
 * and the agent names it when it finishes (finish_run's `title`). Until
 * then, and for every task from before names, screens say how the task
 * reached the agent.
 *
 * invariant: pure, no store and no clock. The web app and the workers share
 * it.
 */

import { isRecord } from '@renkei/guards';

/** invariant: a longer name is cut at a word and ends with "…". */
export const TASK_TITLE_MAX_CHARS = 80;

/** invariant: null when there is nothing to show (not a string, or only white space). */
export function cleanTaskTitle(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const line = text
    .split(/\r?\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .find((part) => part !== '');
  if (!line) return null;
  if (line.length <= TASK_TITLE_MAX_CHARS) return line;
  // why: room is left for the "…", then the cut goes back to the last whole
  // word. One very long word (a pasted address) has no such place and is cut
  // where the room ends.
  const room = line.slice(0, TASK_TITLE_MAX_CHARS - 1);
  const endsOnWord = line[room.length] === ' ';
  const lastSpace = room.lastIndexOf(' ');
  const kept = endsOnWord || lastSpace <= 0 ? room : room.slice(0, lastSpace);
  return `${kept.replace(/[\s,;:.\-–—]+$/, '')}…`;
}

function firstNamed(payload: Record<string, unknown>, fields: readonly string[]): string | null {
  for (const field of fields) {
    const title = cleanTaskTitle(payload[field]);
    if (title) return title;
  }
  return null;
}

/**
 * invariant: tried in this order: an email's `subject`
 * (microsoft/mail.received), a meeting's `topic` (the two Zoom events), then
 * whatever a caller's own payload calls its name.
 */
const EVENT_NAME_FIELDS = ['subject', 'topic', 'title', 'name'] as const;
const API_NAME_FIELDS = ['title', 'subject', 'name'] as const;

export interface TaskTitleInput {
  /** invariant: `agent_runs.trigger_kind`. */
  triggerKind: string;
  /** invariant: the `trigger.*` values, before they are stored. */
  initialState?: unknown;
}

/**
 * invariant: null when what the task was started with does not name it: by
 * hand, on a schedule, or chained after another agent. `message` is what
 * was asked in a chat (apps/web/lib/chat/agent-asks.ts); `task` is what
 * another agent handed over outside a chat
 * (apps/worker-agents/src/teammates.ts).
 *
 * why: an agent chained after another gets only the finished agent's
 * summary, which names the other task, not this one.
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
