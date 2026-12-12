/**
 * A bot's Usage tab (bot-usage.tsx): My usage's figures read for one bot,
 * and under them who used it.
 *
 * "Who used it" is a row for each person who asked it for something, each
 * bot that handed it a task, and each way it started with nobody asking
 * (something it watches, its schedule, another system). The store
 * (`usage.botAskers`) says who by subject and bot id; this gives each a
 * name and the words for how they reached it, and decides whose rows a
 * viewer sees: the bot's owner sees everyone, a colleague it was shared
 * with sees their own asks and nobody else's.
 *
 * Tested in bot-usage.model.test.ts.
 */

import { taskSource } from '@/lib/bots/task-words';

/** One source of the bot's tasks, as the store counts it (BotAskerRow in @renkei/db). */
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

/** The names the page could find for the people and bots in the counts. */
export interface AskerNames {
  /** A person's name or, without one, their email, by subject. */
  people: Readonly<Record<string, string>>;
  /** A bot's name, by id. */
  bots: Readonly<Record<string, string>>;
}

export interface AskerViewer {
  subject: string;
  isOwner: boolean;
}

export interface UsedByRow {
  key: string;
  /** Who: a person, a bot, or "Nobody asked". */
  who: string;
  /** Whether this row is the viewer's own asks. */
  you: boolean;
  /** How the tasks reached the bot. */
  how: string;
  tasks: number;
  failures: number;
  tokens: number;
  /** When the newest of them started (ISO). */
  lastAt: string;
}

/** The viewer's own asks; a person's when it has a subject and it is theirs. */
function isOwn(row: AskerCount, viewer: AskerViewer): boolean {
  return row.askedBySubject !== null && row.askedBySubject === viewer.subject;
}

/**
 * The rows of "Who used it", in the store's order (most tasks first). A
 * person with no recorded name is "Someone who has not signed in since";
 * a bot the owner no longer has is "A bot that is gone".
 */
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
 * How many other people asked it in the period, for the line over the
 * table: only the owner is told, and only people count (not bots, not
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

/** One bucket of the bot's series (UtilizationDay in @renkei/db). */
export interface BotDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
}

/**
 * The bot's series in the shape the activity calendar is drawn from
 * (OrgDay): everything a bot spends is bot tokens, and no other surface
 * has any.
 */
export function calendarDays(days: readonly BotDay[]) {
  return days.map((day) => ({
    day: day.day,
    chatInputTokens: 0,
    chatOutputTokens: 0,
    chatProjectInputTokens: 0,
    chatProjectOutputTokens: 0,
    codeProjectInputTokens: 0,
    codeProjectOutputTokens: 0,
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

/** "3 failed (12%)", "none failed", or nothing to say when there was nothing. */
export function failedHint(failed: number, total: number): string | undefined {
  if (total <= 0) return undefined;
  if (failed <= 0) return 'none failed';
  return `${failed.toLocaleString('en-US')} failed (${Math.round((failed / total) * 100)}%)`;
}
