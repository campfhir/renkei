/**
 * invariant: "who used it" is a row for each person who asked the bot for
 * something, each bot that handed it a task, and each way it started with
 * nobody asking (something it watches, its schedule, another system).
 *
 * security: the bot's owner sees everyone; a colleague it was shared with
 * sees their own asks and nobody else's.
 */

import { taskSource } from '@/lib/bots/task-words';

export interface AskerCount {
  askedBySubject: string | null;
  askedByAgentId: string | null;
  triggerKind: string | null;
  tasks: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  lastAt: string;
}

export interface AskerNames {
  /** invariant: a person's name or, without one, their email, by subject. */
  people: Readonly<Record<string, string>>;
  /** invariant: keyed by bot id. */
  bots: Readonly<Record<string, string>>;
}

export interface AskerViewer {
  subject: string;
  isOwner: boolean;
}

export interface UsedByRow {
  key: string;
  /** invariant: a person, a bot, or "Nobody asked". */
  who: string;

  you: boolean;

  how: string;
  tasks: number;
  failures: number;
  tokens: number;
  /** invariant: ISO; when the newest of them started. */
  lastAt: string;
}

function isOwn(row: AskerCount, viewer: AskerViewer): boolean {
  return row.askedBySubject !== null && row.askedBySubject === viewer.subject;
}

/** invariant: in the store's order (most tasks first). */
export function usedByRows(
  counts: readonly AskerCount[],
  names: AskerNames,
  viewer: AskerViewer
): UsedByRow[] {
  return counts
    .filter((row) => viewer.isOwner || isOwn(row, viewer))
    .map((row) => {
      const tokens = row.inputTokens + row.outputTokens;
      const base = { tasks: row.tasks, failures: row.failures, tokens, lastAt: row.lastAt };
      if (row.askedBySubject !== null) {
        const you = isOwn(row, viewer);
        return {
          ...base,
          key: `person:${row.askedBySubject}`,
          who: you
            ? 'You'
            : (names.people[row.askedBySubject] ?? 'Someone who has not signed in since'),
          you,
          how: 'Asked it',
        };
      }
      if (row.askedByAgentId !== null) {
        return {
          ...base,
          key: `bot:${row.askedByAgentId}`,
          who: names.bots[row.askedByAgentId] ?? 'A bot that is gone',
          you: false,
          how: 'Handed it a task',
        };
      }
      return {
        ...base,
        key: `kind:${row.triggerKind ?? ''}`,
        who: 'Nobody asked',
        you: false,
        how: taskSource(row.triggerKind ?? ''),
      };
    });
}

/**
 * security: only the owner is told, and only people count (not bots, not
 * what it watches).
 */
export function othersLine(rows: readonly UsedByRow[], viewer: AskerViewer): string | null {
  if (!viewer.isOwner) return null;
  const others = rows.filter((row) => row.key.startsWith('person:') && !row.you).length;
  if (others === 0) return 'Nobody else asked it in this period.';
  return others === 1
    ? 'One other person asked it in this period.'
    : `${others} other people asked it in this period.`;
}

export interface BotDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
}

/** why: everything a bot spends is bot tokens, and no other surface has any. */
export function calendarDays(days: readonly BotDay[]) {
  return days.map((day) => ({
    day: day.day,
    chatInputTokens: 0,
    chatOutputTokens: 0,
    spaceInputTokens: 0,
    spaceOutputTokens: 0,
    codeSpaceInputTokens: 0,
    codeSpaceOutputTokens: 0,
    agentInputTokens: day.inputTokens,
    agentOutputTokens: day.outputTokens,
    imageInputTokens: 0,
    imageOutputTokens: 0,
    images: 0,
    imageBytes: 0,
    documentInputTokens: 0,
    documentOutputTokens: 0,
    runs: day.runs,
    failures: day.failures,
    toolCalls: day.toolCalls,
    toolErrors: day.toolErrors,
  }));
}

/** example: "3 failed (12%)", "none failed", or nothing to say when there was nothing. */
export function failedHint(failed: number, total: number): string | undefined {
  if (total <= 0) return undefined;
  if (failed <= 0) return 'none failed';
  return `${failed.toLocaleString('en-US')} failed (${Math.round((failed / total) * 100)}%)`;
}
