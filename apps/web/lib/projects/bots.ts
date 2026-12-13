/**
 * Bots on a project: a person who does work on it brings in a bot of
 * their own to help them. The bot has no role. It works for the person
 * who brought it, with its own tools on that person's accounts, and it
 * leaves the project when they do.
 *
 * A bot helps with a deliverable once it is put on one, and only on a
 * deliverable that belongs to the person who brought it. That person
 * asks it for work from the deliverable's page; what it answers is kept
 * there for everyone on the project to read. Pure: the routes refuse by
 * these rules and the screens offer by them.
 */

import type { AskPhase } from '@/lib/chat/agent-ask-view';
import type { CharterText } from './charter';
import { canChangePlan, canManagePeople, canOwnWork, type ProjectRole } from './roles';
import type { DoneWhenItem } from './sign-off';

/** How much a person may hand a bot in one go. */
export const BOT_TASK_MAX_CHARS = 4_000;

/** A bot on a project, as its screens show it. */
export interface ProjectBotView {
  agentId: string;
  name: string;
  description: string | null;
  /** The subject of who brought it in: whose bot it is. */
  broughtBy: string;
  /** Switched off by its owner: on the project, but not to be asked. */
  enabled: boolean;
}

/** One thing a bot was asked for on a deliverable, and what came of it. */
export interface BotWorkView {
  runId: string;
  agentId: string;
  botName: string;
  askedBy: string;
  /** What it was asked; null when the project's key does not open. */
  task: string | null;
  phase: AskPhase;
  /** One line on where it stands. */
  status: string;
  /** What the bot answered, once it has (markdown). */
  reply: string | null;
  /** The task's own page, for the bot's owner; null for anyone else. */
  runPath: string | null;
  askedAt: string;
}

type Bot = Pick<ProjectBotView, 'agentId' | 'broughtBy'>;

/** Why this person may not bring this bot in, or null when they may. */
export function bringBotRefusal(
  role: ProjectRole,
  subject: string,
  bot: { ownerSubject: string } | null
): string | null {
  if (!canOwnWork(role))
    return 'Stakeholders follow the work but do not do it, so they bring in no bots.';
  if (!bot || bot.ownerSubject !== subject) return 'You can bring in a bot of your own.';
  return null;
}

/** Why this person may not take a bot off the project: it is its person's to take, or the project manager's. */
export function removeBotRefusal(role: ProjectRole, subject: string, bot: Bot): string | null {
  return bot.broughtBy === subject || canManagePeople(role)
    ? null
    : 'A bot is taken off by whoever brought it in, or by the project manager.';
}

/** The bots that can help with a deliverable: its owner's. */
export function helperOptions<T extends Bot>(
  bots: readonly T[],
  deliverable: { ownerSubject: string | null }
): T[] {
  return deliverable.ownerSubject === null
    ? []
    : bots.filter((bot) => bot.broughtBy === deliverable.ownerSubject);
}

/**
 * Why this person may not put `agentId` on a deliverable (null takes the
 * bot off it), or null when they may: its owner or whoever changes the
 * plan chooses, from the bots its owner brought in.
 */
export function helperRefusal(
  role: ProjectRole,
  subject: string,
  deliverable: { ownerSubject: string | null },
  bots: readonly Bot[],
  agentId: string | null
): string | null {
  if (deliverable.ownerSubject !== subject && !canChangePlan(role))
    return 'This deliverable belongs to someone else.';
  if (agentId === null) return null;
  if (deliverable.ownerSubject === null) return 'Give the deliverable an owner first.';
  return helperOptions(bots, deliverable).some((bot) => bot.agentId === agentId)
    ? null
    : 'A bot helps with the work of the person who brought it in.';
}

/** Why this person may not ask the deliverable's bot for work, or null when they may. */
export function askBotRefusal(
  subject: string,
  deliverable: { helperAgentId: string | null; status: string },
  bots: readonly (Bot & { enabled: boolean })[]
): string | null {
  const bot = bots.find((item) => item.agentId === deliverable.helperAgentId);
  if (!bot) return 'No bot is helping with this deliverable.';
  if (bot.broughtBy !== subject) return 'A bot takes work from the person who brought it in.';
  if (!bot.enabled) return 'This bot is switched off. Switch it on from its page first.';
  if (deliverable.status === 'done') return 'This deliverable is signed off.';
  return null;
}

/** Whether a piece of work can still move by itself, so the page should look again. */
export const workIsLive = (work: readonly Pick<BotWorkView, 'phase'>[]): boolean =>
  work.some(
    (item) => item.phase === 'queued' || item.phase === 'working' || item.phase === 'waiting'
  );

const list = (title: string, lines: readonly string[]): string[] =>
  lines.length > 0 ? [`${title}:`, ...lines.map((line) => `- ${line}`)] : [];

/**
 * What a bot is handed: the person's ask, then what it is for — the
 * project, the charter in force and the deliverable with what done
 * looks like — so its answer fits the work and not just the sentence.
 */
export function botTask(input: {
  ask: string;
  project: { name: string; goal: string | null };
  charter: CharterText | null;
  milestone: string;
  deliverable: { name: string; dueDate: string | null; doneWhen: readonly DoneWhenItem[] };
}): string {
  const { project, charter, deliverable } = input;
  const about = [
    `Project: ${project.name}${project.goal ? ` — ${project.goal}` : ''}`,
    `Deliverable: ${deliverable.name} (milestone: ${input.milestone}${deliverable.dueDate ? `, due ${deliverable.dueDate}` : ''})`,
    ...list(
      'It is done when',
      deliverable.doneWhen.map((item) => `${item.text}${item.met ? ' (already met)' : ''}`)
    ),
    ...(charter
      ? [
          ...(charter.why ? [`Why the project exists: ${charter.why}`] : []),
          ...list('In scope', charter.inScope),
          ...list('Not in scope', charter.outOfScope),
        ]
      : []),
  ];
  return [
    input.ask.trim(),
    '',
    'This is for a deliverable on a project. What it is part of:',
    ...about,
  ].join('\n');
}
