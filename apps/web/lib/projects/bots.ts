/**
 * Bots on a project: a person who does work on it brings in bots of
 * their own, each for what it is good at. A bot has no role. It works
 * for the person who brought it, with its own tools on that person's
 * accounts; on the project it may do what that person may, and it
 * leaves when they do.
 *
 * Work is always given to a person, who stays answerable for it. Once a
 * deliverable is theirs they hand it to one of their bots, or keep a
 * rule that their bots take the lead on whatever lands with them. The
 * bot starts at once: it moves the deliverable along, and hands it in
 * when what done looks like is met. A bot that is not suited to the
 * work says so and leaves it with its person. What is a person's to
 * decide (signing work off, saying yes to a charter) a bot only
 * proposes, and its owner accepts.
 *
 * Pure: the routes and the bots' tools refuse by these rules and the
 * screens offer by them.
 */

import type { AskPhase } from '@/lib/chat/agent-ask-view';
import type { CharterText } from './charter';
import { canChangePlan, canManagePeople, canOwnWork, type ProjectRole } from './roles';
import type { DoneWhenItem } from './sign-off';

/** How much a person may hand a bot in one go. */
export const BOT_TASK_MAX_CHARS = 4_000;
/** How much a person says about what a bot is on the project for. */
export const BOT_FOCUS_MAX_CHARS = 200;

/** What a bot is told when work is handed to it with nothing more said. */
export const PICKUP_ASK = 'Take this on.';
/** What a bot is told when its work comes back with a note. */
export const returnedAsk = (note: string): string =>
  `This was sent back. Put right what the note says, then hand it in again:\n${note}`;

/** A bot on a project, as its screens show it. */
export interface ProjectBotView {
  agentId: string;
  name: string;
  description: string | null;
  /** The subject of who brought it in: whose bot it is. */
  broughtBy: string;
  /** What it is on the project for, in their words; null when they said nothing. */
  focus: string | null;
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
 * Why this person may not hand a deliverable to the bot `agentId` (null
 * takes it back), or null when they may: work is given to a person, and
 * it is theirs to hand on to one of their own bots.
 */
export function helperRefusal(
  subject: string,
  deliverable: { ownerSubject: string | null },
  bots: readonly Bot[],
  agentId: string | null
): string | null {
  if (deliverable.ownerSubject === null) return 'Give the deliverable an owner first.';
  if (deliverable.ownerSubject !== subject)
    return 'Work is handed to a bot by the person it was given to.';
  if (agentId === null) return null;
  return helperOptions(bots, deliverable).some((bot) => bot.agentId === agentId)
    ? null
    : 'A bot works on what was given to the person who brought it in.';
}

/**
 * Why a bot may not change this deliverable, or null when it may: a bot
 * of someone who changes the plan may, as they may; any other bot only
 * the work that was handed to it.
 */
export function botDeliverableRefusal(
  role: ProjectRole,
  deliverable: { helperAgentId: string | null },
  agentId: string
): string | null {
  return canChangePlan(role) || deliverable.helperAgentId === agentId
    ? null
    : 'This deliverable was not handed to you. Leave it to whoever it was given to.';
}

/** The bots that could take the lead on a person's work: theirs, and switched on. */
export function leadCandidates<T extends Bot & { enabled: boolean }>(
  bots: readonly T[],
  ownerSubject: string
): T[] {
  return bots.filter((bot) => bot.broughtBy === ownerSubject && bot.enabled);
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
 * What a bot is handed: what it is asked, then what it is part of — the
 * project, the charter in force and the deliverable with what done
 * looks like — and how to work on it: move it along, hand it in when it
 * is done, and leave alone what it is not suited for.
 */
export function botTask(input: {
  ask: string;
  /** Who the bot works for here, by name. */
  person: string;
  /** What the bot is on the project for, in its person's words. */
  focus: string | null;
  project: { id: string; name: string; goal: string | null };
  charter: CharterText | null;
  milestone: string;
  deliverable: {
    id: string;
    name: string;
    dueDate: string | null;
    doneWhen: readonly DoneWhenItem[];
  };
}): string {
  const { project, charter, deliverable, person } = input;
  const about = [
    `Project: ${project.name}${project.goal ? ` — ${project.goal}` : ''} (projectId ${project.id})`,
    `Deliverable: ${deliverable.name} (deliverableId ${deliverable.id}; milestone: ${input.milestone}${deliverable.dueDate ? `, due ${deliverable.dueDate}` : ''})`,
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
    `This is a deliverable on a project. It was given to ${person}, who handed it to you and stays answerable for it.`,
    ...about,
    '',
    'How to work on it:',
    ...(input.focus ? [`- On this project you are there for: ${input.focus}`] : []),
    `- First decide whether this is work for you. If it is outside what you are for, or your tools cannot do it, do not attempt it and change nothing: finish, and say what is missing. It stays with ${person}.`,
    '- Otherwise mark it in progress (project_deliverable_update), do the work, and tick off what done looks like as each line is met.',
    `- When every line is met, hand it in (status in_review). A person signs it off; that is never yours to do. If something is still open, leave it in progress and say what ${person} needs to do.`,
    '- Your finish_run `result` is shown on the deliverable as your work, for everyone on the project: put the work itself there, complete on its own.',
  ].join('\n');
}

/** What the model choosing a lead bot is shown: the work, and each bot with what it is for. */
export function leadPrompt(
  deliverable: { name: string; milestone: string; doneWhen: readonly DoneWhenItem[] },
  candidates: readonly Pick<ProjectBotView, 'agentId' | 'name' | 'description' | 'focus'>[]
): string {
  return [
    `Work to hand out: ${deliverable.name} (milestone: ${deliverable.milestone})`,
    ...list(
      'It is done when',
      deliverable.doneWhen.map((item) => item.text)
    ),
    '',
    'The bots that could take it:',
    ...candidates.map(
      (bot) =>
        `- ${bot.agentId}: ${bot.name}${bot.focus ? ` — here for: ${bot.focus}` : ''}${bot.description ? ` — ${bot.description}` : ''}`
    ),
  ].join('\n');
}

/** The bot the model chose, when it is one of the candidates; null for none of them. */
export function leadChoice(candidates: readonly Bot[], chosen: unknown): string | null {
  return typeof chosen === 'string' && candidates.some((bot) => bot.agentId === chosen)
    ? chosen
    : null;
}
