/**
 * A project's charter: why the project exists, what done looks like,
 * what is in and out, who decides what, and the risks. It is written in
 * versions. A version is a draft while it is written, waits once it is
 * sent to the sponsor, and is in force when the sponsor says yes; the
 * charter in force is the highest approved version, and only one
 * version is open at a time.
 *
 * The manager or product owner writes the first. After that anyone on
 * the project may suggest a change, and nothing changes until the
 * sponsor approves it. Nothing here is stored or fetched: the rules are
 * read by the routes that refuse and the screens that hide.
 */

import { isRecord, isString } from '@renkei/guards';
import { canChangePlan, type ProjectRole } from './roles';

export const CHARTER_STATUSES = ['draft', 'waiting', 'approved'] as const;
export type CharterStatus = (typeof CHARTER_STATUSES)[number];

export const isCharterStatus = (value: unknown): value is CharterStatus =>
  CHARTER_STATUSES.some((status) => status === value);

export interface CharterText {
  why: string;
  done: string[];
  inScope: string[];
  outOfScope: string[];
  decides: string[];
  risks: string[];
}

export type CharterList = Exclude<keyof CharterText, 'why'>;

/** The lists of a charter, in the order they are read, each with what to put in it. */
export const CHARTER_LISTS: readonly { key: CharterList; label: string; hint: string }[] = [
  { key: 'done', label: 'What done looks like', hint: 'How everyone will know it is finished.' },
  { key: 'inScope', label: 'In scope', hint: 'What this project will deliver.' },
  { key: 'outOfScope', label: 'Not in scope', hint: 'What it will leave alone.' },
  { key: 'decides', label: 'Who decides what', hint: 'A person and what is theirs to decide.' },
  { key: 'risks', label: 'Risks we are watching', hint: 'What could get in the way.' },
];
export const CHARTER_WHY_LABEL = 'Why we are doing this';

export const CHARTER_WHY_MAX_CHARS = 4_000;
export const CHARTER_LINE_MAX_CHARS = 300;
export const CHARTER_MAX_LINES = 30;
export const CHARTER_NOTE_MAX_CHARS = 500;

export const emptyCharter = (): CharterText => ({
  why: '',
  done: [],
  inScope: [],
  outOfScope: [],
  decides: [],
  risks: [],
});

function lines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isString)
    .map((line) => line.trim().slice(0, CHARTER_LINE_MAX_CHARS))
    .filter(Boolean)
    .slice(0, CHARTER_MAX_LINES);
}

/** A charter's text out of anything shaped like one, trimmed to its limits; null for anything else. */
export function readCharterText(value: unknown): CharterText | null {
  if (!isRecord(value)) return null;
  return {
    why: isString(value.why) ? value.why.trim().slice(0, CHARTER_WHY_MAX_CHARS) : '',
    done: lines(value.done),
    inScope: lines(value.inScope),
    outOfScope: lines(value.outOfScope),
    decides: lines(value.decides),
    risks: lines(value.risks),
  };
}

/** A charter's text as it was stored; null when what is there is not one (it could not be opened). */
export function parseCharter(stored: string): CharterText | null {
  try {
    return readCharterText(JSON.parse(stored));
  } catch {
    return null;
  }
}

export const charterIsBlank = (text: CharterText): boolean =>
  !text.why && CHARTER_LISTS.every((list) => text[list.key].length === 0);

/** A box of typed lines as a list: one item a line, blanks dropped. */
export const linesOf = (typed: string): string[] => lines(typed.split('\n'));

export interface CharterView {
  id: string;
  version: number;
  status: CharterStatus;
  /** Null when it could not be opened. */
  text: CharterText | null;
  /** What this version changes, in a line. */
  summary: string | null;
  authorSubject: string;
  /** ISO instants. */
  createdAt: string;
  sentAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** The note it was sent back with. */
  note: string | null;
}

/** The charter in force: the highest approved version. */
export const charterInForce = (charters: readonly CharterView[]): CharterView | null =>
  charters
    .filter((charter) => charter.status === 'approved')
    .reduce<CharterView | null>(
      (best, charter) => (best && best.version > charter.version ? best : charter),
      null
    );

/** The version being written or waiting for the sponsor, if there is one. */
export const openCharter = (charters: readonly CharterView[]): CharterView | null =>
  charters.find((charter) => charter.status !== 'approved') ?? null;

export type CharterStep = 'write' | 'edit' | 'withdraw' | 'send' | 'approve' | 'sendBack';

interface Actor {
  subject: string;
  role: ProjectRole;
}

interface Chartered {
  sponsorSubject: string | null;
  charters: readonly CharterView[];
}

/** Why this person may not take this step with the charter, or null when they may. */
export function charterRefusal(actor: Actor, project: Chartered, step: CharterStep): string | null {
  const open = openCharter(project.charters);
  if (step === 'write') {
    if (open) return 'A version is already being written. One at a time.';
    if (!charterInForce(project.charters) && !canChangePlan(actor.role))
      return 'The project manager or product owner writes the first charter.';
    return null;
  }
  if (!open) return 'There is no draft of the charter.';
  if (step === 'approve' || step === 'sendBack') {
    if (open.status !== 'waiting') return 'It has not been sent to the sponsor yet.';
    return actor.subject === project.sponsorSubject
      ? null
      : 'Only the sponsor says yes to the charter.';
  }
  if (open.status !== 'draft') return 'It is with the sponsor now.';
  if (open.authorSubject !== actor.subject && !canChangePlan(actor.role))
    return 'This draft is someone else’s.';
  if (step !== 'send') return null;
  if (!project.sponsorSubject)
    return 'Name a sponsor first: the person who says yes to the charter.';
  if (!open.text || charterIsBlank(open.text)) return 'Write something first.';
  return null;
}

export interface CharterEvent {
  /** `"Version 2 approved"`, or the line a change was suggested with. */
  what: string;
  who: string;
  at: string;
}

/** What happened to the charter, newest first: each version written, sent, sent back or approved. */
export function charterHistory(charters: readonly CharterView[]): CharterEvent[] {
  const events = charters.flatMap((charter): CharterEvent[] => {
    const name = `Version ${charter.version}`;
    const written: CharterEvent = {
      what: charter.summary ?? (charter.version === 1 ? `${name} drafted` : `${name} suggested`),
      who: charter.authorSubject,
      at: charter.createdAt,
    };
    const decided: CharterEvent[] =
      charter.decidedBy && charter.decidedAt
        ? [
            {
              what: charter.status === 'approved' ? `${name} approved` : `${name} sent back`,
              who: charter.decidedBy,
              at: charter.decidedAt,
            },
          ]
        : [];
    const sent: CharterEvent[] =
      charter.status === 'waiting' && charter.sentAt
        ? [{ what: `${name} sent to the sponsor`, who: charter.authorSubject, at: charter.sentAt }]
        : [];
    return [written, ...decided, ...sent];
  });
  return events.sort((a, b) => b.at.localeCompare(a.at));
}
