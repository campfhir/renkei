/**
 * invariant: a bot has no role. It works for the person who brought it
 * in, with its own tools on that person's accounts; on the project it may
 * do what that person may, and it leaves when they do.
 *
 * invariant: work is always given to a person, who stays answerable for
 * it and hands it on to one of their own bots. What is a person's to
 * decide (signing work off, saying yes to a charter) a bot only proposes,
 * and its owner accepts.
 *
 * invariant: pure. The routes and the bots' tools refuse by these rules
 * and the screens offer by them.
 */

import type { AskPhase } from '@/lib/chat/agent-ask-view';
import type { CharterText } from './charter';
import { canChangePlan, canManagePeople, canOwnWork, type ProjectRole } from './roles';
import type { DoneWhenItem } from './sign-off';

export const BOT_TASK_MAX_CHARS = 4_000;
export const BOT_FOCUS_MAX_CHARS = 200;

export const PICKUP_ASK = 'Take this on.';
export const returnedAsk = (note: string): string =>
  `This was sent back. Put right what the note says, then hand it in again:\n${note}`;

export interface ProjectBotView {
  agentId: string;
  name: string;
  description: string | null;
  /** invariant: the subject of the person whose bot it is. */
  broughtBy: string;
  /** invariant: in its person's words; null when they said nothing. */
  focus: string | null;
  /** invariant: false is switched off by its owner: on the project, but not to be asked. */
  enabled: boolean;
}

export interface BotWorkView {
  runId: string;
  agentId: string;
  botName: string;
  askedBy: string;
  /** invariant: null when the project's key does not open. */
  task: string | null;
  phase: AskPhase;
  status: string;
  /** invariant: markdown; null until the bot has answered. */
  reply: string | null;
  /** invariant: null for anyone but the bot's owner. */
  runPath: string | null;
  askedAt: string;
}

type Bot = Pick<ProjectBotView, 'agentId' | 'broughtBy'>;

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

export function removeBotRefusal(role: ProjectRole, subject: string, bot: Bot): string | null {
  return bot.broughtBy === subject || canManagePeople(role)
    ? null
    : 'A bot is taken off by whoever brought it in, or by the project manager.';
}

export function helperOptions<T extends Bot>(
  bots: readonly T[],
  deliverable: { ownerSubject: string | null }
): T[] {
  return deliverable.ownerSubject === null
    ? []
    : bots.filter((bot) => bot.broughtBy === deliverable.ownerSubject);
}

/** invariant: an `agentId` of null takes the deliverable back from its bot. */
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

/** invariant: `role` is that of the person the bot works for. */
export function botDeliverableRefusal(
  role: ProjectRole,
  deliverable: { helperAgentId: string | null },
  agentId: string
): string | null {
  return canChangePlan(role) || deliverable.helperAgentId === agentId
    ? null
    : 'This deliverable was not handed to you. Leave it to whoever it was given to.';
}

export function leadCandidates<T extends Bot & { enabled: boolean }>(
  bots: readonly T[],
  ownerSubject: string
): T[] {
  return bots.filter((bot) => bot.broughtBy === ownerSubject && bot.enabled);
}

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

/** why: work in one of these phases can still move by itself, so the page looks again. */
export const workIsLive = (work: readonly Pick<BotWorkView, 'phase'>[]): boolean =>
  work.some(
    (item) => item.phase === 'queued' || item.phase === 'working' || item.phase === 'waiting'
  );

const list = (title: string, lines: readonly string[]): string[] =>
  lines.length > 0 ? [`${title}:`, ...lines.map((line) => `- ${line}`)] : [];

export function botTask(input: {
  ask: string;
  /** invariant: a name, not a subject. */
  person: string;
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

export function leadChoice(candidates: readonly Bot[], chosen: unknown): string | null {
  return typeof chosen === 'string' && candidates.some((bot) => bot.agentId === chosen)
    ? chosen
    : null;
}
