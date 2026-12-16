/**
 * invariant: a version is a draft while it is written, waits once it is
 * sent to the sponsors, and is in force when enough of them say yes. The
 * charter in force is the highest approved version, and only one version
 * is open at a time. A suggested change alters nothing until it is
 * approved.
 *
 * why: the project manager can approve on the sponsors' behalf because
 * some sponsors do not use the app; that is recorded as such.
 *
 * invariant: nothing here is stored or fetched. The rules are read by the
 * routes that refuse and the screens that hide.
 */

import { isRecord, isString } from '@renkei/guards';
import { canChangePlan, type ProjectRole } from './roles';

export const CHARTER_STATUSES = ['draft', 'waiting', 'approved'] as const;
export type CharterStatus = (typeof CHARTER_STATUSES)[number];

export const isCharterStatus = (value: unknown): value is CharterStatus =>
  CHARTER_STATUSES.some((status) => status === value);

export const APPROVAL_RULES = ['any', 'majority', 'all'] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];

export const isApprovalRule = (value: unknown): value is ApprovalRule =>
  APPROVAL_RULES.some((rule) => rule === value);

export const APPROVAL_RULE_LABEL: Record<ApprovalRule, string> = {
  any: 'Any one sponsor says yes',
  majority: 'Most sponsors say yes',
  all: 'Every sponsor says yes',
};

/** invariant: at least one sponsor must say yes, however few there are. */
export function approvalsNeeded(rule: ApprovalRule, sponsors: number): number {
  if (rule === 'all') return Math.max(1, sponsors);
  if (rule === 'majority') return Math.floor(sponsors / 2) + 1;
  return 1;
}

export interface CharterText {
  why: string;
  done: string[];
  inScope: string[];
  outOfScope: string[];
  decides: string[];
  risks: string[];
}

export type CharterList = Exclude<keyof CharterText, 'why'>;

/** invariant: in the order they are read. */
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

export function parseCharter(stored: string): CharterText | null {
  try {
    return readCharterText(JSON.parse(stored));
  } catch {
    return null;
  }
}

export const charterIsBlank = (text: CharterText): boolean =>
  !text.why && CHARTER_LISTS.every((list) => text[list.key].length === 0);

export const linesOf = (typed: string): string[] => lines(typed.split('\n'));

export interface CharterView {
  id: string;
  version: number;
  status: CharterStatus;
  /** invariant: null when it could not be opened. */
  text: CharterText | null;
  summary: string | null;
  authorSubject: string;
  /** invariant: ISO instants. */
  createdAt: string;
  sentAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** invariant: the note it was sent back with. */
  note: string | null;
  /** invariant: the subjects who said yes while it waits, first first. */
  approvedBy: string[];
  /** invariant: true when the project manager approved on the sponsors' behalf. */
  override: boolean;
}

export const charterInForce = (charters: readonly CharterView[]): CharterView | null =>
  charters
    .filter((charter) => charter.status === 'approved')
    .reduce<CharterView | null>(
      (best, charter) => (best && best.version > charter.version ? best : charter),
      null
    );

export const openCharter = (charters: readonly CharterView[]): CharterView | null =>
  charters.find((charter) => charter.status !== 'approved') ?? null;

export type CharterStep =
  'write' | 'edit' | 'withdraw' | 'send' | 'approve' | 'sendBack' | 'override';

interface Actor {
  subject: string;
  role: ProjectRole;
}

interface Chartered {
  /** invariant: subjects. */
  sponsors: readonly string[];
  charterApproval: ApprovalRule;
  charters: readonly CharterView[];
}

export interface ApprovalCount {
  /** invariant: a yes from someone no longer a sponsor does not count. */
  said: string[];
  waiting: string[];
  needed: number;
  enough: boolean;
}

export function approvalCount(
  project: Omit<Chartered, 'charters'>,
  charter: CharterView
): ApprovalCount {
  const said = project.sponsors.filter((subject) => charter.approvedBy.includes(subject));
  const needed = approvalsNeeded(project.charterApproval, project.sponsors.length);
  return {
    said,
    waiting: project.sponsors.filter((subject) => !said.includes(subject)),
    needed,
    enough: project.sponsors.length > 0 && said.length >= needed,
  };
}

export function charterRefusal(actor: Actor, project: Chartered, step: CharterStep): string | null {
  const open = openCharter(project.charters);
  if (step === 'write') {
    if (open) return 'A version is already being written. One at a time.';
    if (!charterInForce(project.charters) && !canChangePlan(actor.role))
      return 'The project manager or product owner writes the first charter.';
    return null;
  }
  if (!open) return 'There is no draft of the charter.';
  if (step === 'approve' || step === 'sendBack' || step === 'override') {
    if (open.status !== 'waiting') return 'It has not been sent to the sponsors yet.';
    if (step === 'override')
      return actor.role === 'manager'
        ? null
        : 'Only the project manager approves on the sponsors’ behalf.';
    if (!project.sponsors.includes(actor.subject)) return 'Only a sponsor says yes to the charter.';
    return step === 'approve' && open.approvedBy.includes(actor.subject)
      ? 'You have already said yes.'
      : null;
  }
  if (open.status !== 'draft') return 'It is with the sponsors now.';
  if (open.authorSubject !== actor.subject && !canChangePlan(actor.role))
    return 'This draft is someone else’s.';
  if (step !== 'send') return null;
  if (project.sponsors.length === 0)
    return 'Name a sponsor first: the person who says yes to the charter.';
  if (!open.text || charterIsBlank(open.text)) return 'Write something first.';
  return null;
}

export interface CharterEvent {
  /** example: `"Version 2 approved"`, or the line a change was suggested with. */
  what: string;
  who: string;
  at: string;
}

/** invariant: newest first. */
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
              what:
                charter.status !== 'approved'
                  ? `${name} sent back`
                  : charter.override
                    ? `${name} approved on the sponsors’ behalf`
                    : `${name} approved`,
              who: charter.decidedBy,
              at: charter.decidedAt,
            },
          ]
        : [];
    const sent: CharterEvent[] =
      charter.status === 'waiting' && charter.sentAt
        ? [{ what: `${name} sent to the sponsors`, who: charter.authorSubject, at: charter.sentAt }]
        : [];
    return [written, ...decided, ...sent];
  });
  return events.sort((a, b) => b.at.localeCompare(a.at));
}
