/**
 * Asking about a project, and asking something of it.
 *
 * Anyone on a project chats with its assistant: a chat whose assistant
 * is told the plan, who is on it, and — for whoever may read them — the
 * charter, risks and files (`askBrief`). The chat is the asker's alone.
 * For someone who reads along the assistant changes nothing; for the
 * team it also makes the changes they may make.
 *
 * What a person wants of the project is an _ask_: a question, or a
 * request for something to be done or changed, raised from the chat once
 * it is specific enough to act on. The team reads every ask; a
 * stakeholder or follower reads their own. Whoever runs the plan takes a
 * request on as a deliverable, answers an ask (and may keep the answer
 * in the FAQ, which everyone reads), declines it, or puts it to a
 * decision (decisions.ts). Whoever asked may withdraw it while it waits.
 *
 * Pure: who is asking and what the project holds are passed in.
 */

import { isRecord } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';
import { CHARTER_LISTS, charterInForce } from './charter';
import type { FileMove } from './moving';
import type { ProjectView } from './plan';
import type { ClosedView } from './closing';
import { madeOf, openRisks, riskLevel, touches, type RiskView } from './risks';
import {
  canChangePlan,
  isTeam,
  readsAlong,
  ROLE_LABEL,
  seesInside,
  STATUS_LABEL,
  type ProjectRole,
} from './roles';
import { DECISION_STATUS_LABEL, type DecisionView } from './decisions';

export const REQUEST_MAX_CHARS = 1_000;
export const REQUEST_NOTE_MAX_CHARS = 1_000;
export const REQUEST_NAME_MAX_CHARS = 200;

export const REQUEST_TITLE_MAX_CHARS = 200;
export const FAQ_MAX_CHARS = 2_000;

export const ASK_KINDS = ['question', 'request'] as const;
export type AskKind = (typeof ASK_KINDS)[number];

export const isAskKind = (value: unknown): value is AskKind =>
  ASK_KINDS.some((kind) => kind === value);

export const ASK_KIND_LABEL: Record<AskKind, string> = { question: 'Question', request: 'Request' };

export const REQUEST_STATUSES = ['open', 'accepted', 'answered', 'declined', 'withdrawn'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const isRequestStatus = (value: unknown): value is RequestStatus =>
  REQUEST_STATUSES.some((status) => status === value);

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  open: 'Waiting',
  accepted: 'Taken on',
  answered: 'Answered',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

/** A request as the screens show it. */
export interface RequestView {
  id: string;
  askedBy: string;
  kind: AskKind;
  /** What it is about, in a line; null for one asked before asks had titles. */
  title: string | null;
  /** What was asked; null while the project's key does not open. */
  text: string | null;
  /** The decision it was put to, while that is undecided. */
  decisionId: string | null;
  status: RequestStatus;
  answeredBy: string | null;
  answeredAt: string | null;
  note: string | null;
  /** The deliverable it became, while that exists. */
  deliverableId: string | null;
  askedAt: string;
}

/** An answer worth keeping, as everyone on the project reads it. */
export interface FaqView {
  id: string;
  question: string | null;
  answer: string | null;
  answeredBy: string;
  updatedAt: string;
}

/** A file the project holds, as the screens show it. */
export interface ProjectFileView {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  addedBy: string;
  addedAt: string;
  /** Where the file is kept: the project's SharePoint folder, or Renkei while it has none. */
  keptIn: 'sharepoint' | 'renkei';
  /** Where it opens: in SharePoint, or as a download from Renkei. */
  href: string;
  /**
   * How its move to SharePoint stands: for a file still in Renkei on a
   * project that keeps its files in SharePoint; null for any other.
   */
  move: FileMove | null;
  /** What it is about, as the organization's model or a person wrote it. */
  title: string | null;
  description: string | null;
  tags: string[];
  /** True while a file just added to SharePoint is being read and described. */
  describing: boolean;
}

/** Whoever runs the plan answers requests. */
export const canAnswerRequests = (role: ProjectRole): boolean => canChangePlan(role);

/** The team keeps the project's files; a stakeholder reads them. */
export const canKeepFiles = (role: ProjectRole): boolean => isTeam(role);

/** A chat with the project's assistant is its asker's alone. */
export const readsAsk = (ask: { ownerSubject: string }, viewer: { subject: string }): boolean =>
  ask.ownerSubject === viewer.subject;

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const words = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null;

export interface NewAsk {
  kind: AskKind;
  title: string | null;
  text: string;
}

/**
 * `{ request, kind?, title? }`: what the person is asking, as a question
 * or (when it does not say) a request, with a line on what it is about.
 */
export function readRequest(body: unknown): Read<NewAsk> {
  const text = isRecord(body) ? words(body.request, REQUEST_MAX_CHARS) : null;
  if (!isRecord(body) || !text) return { ok: false, error: 'Say what you are asking for.' };
  return {
    ok: true,
    value: {
      kind: isAskKind(body.kind) ? body.kind : 'request',
      title: words(body.title, REQUEST_TITLE_MAX_CHARS),
      text,
    },
  };
}

export type RequestAnswer =
  | { kind: 'accept'; name: string; milestoneId: string; note: string | null }
  | { kind: 'answer'; note: string; faq: boolean }
  | { kind: 'decline'; note: string }
  | { kind: 'withdraw' }
  | { kind: 'decide'; stakeholdersVote?: boolean };

/**
 * `{ answer: 'accept', name, milestoneId, note? }` takes it on as a
 * deliverable; `{ answer: 'answer' | 'decline', note }` says why not, or
 * what the answer is, and `faq: true` keeps the answer in the FAQ.
 * `{ answer: 'withdraw' }` is the asker taking it back, and `{ answer:
 * 'decide', stakeholdersVote? }` puts it to a decision.
 */
export function readRequestAnswer(body: unknown): Read<RequestAnswer> {
  if (!isRecord(body)) return { ok: false, error: 'Say how you answer it.' };
  const note = words(body.note, REQUEST_NOTE_MAX_CHARS);
  if (body.answer === 'withdraw') return { ok: true, value: { kind: 'withdraw' } };
  if (body.answer === 'decide')
    return {
      ok: true,
      value: {
        kind: 'decide',
        ...(typeof body.stakeholdersVote === 'boolean'
          ? { stakeholdersVote: body.stakeholdersVote }
          : {}),
      },
    };
  if (body.answer === 'accept') {
    const name = words(body.name, REQUEST_NAME_MAX_CHARS);
    if (!name) return { ok: false, error: 'Give the deliverable a name.' };
    if (typeof body.milestoneId !== 'string' || !isUuid(body.milestoneId))
      return { ok: false, error: 'Pick the milestone it belongs under.' };
    return { ok: true, value: { kind: 'accept', name, milestoneId: body.milestoneId, note } };
  }
  if (body.answer === 'answer' || body.answer === 'decline') {
    if (!note)
      return {
        ok: false,
        error:
          body.answer === 'decline'
            ? 'Say why, so they are not left guessing.'
            : 'Write the answer.',
      };
    return {
      ok: true,
      value:
        body.answer === 'answer'
          ? { kind: 'answer', note, faq: body.faq === true }
          : { kind: 'decline', note },
    };
  }
  return { ok: false, error: 'Say how you answer it.' };
}

/** The asks a person on the project sees: the team all of them, anyone reading along their own. */
export const requestsFor = <T extends { askedBy: string }>(
  requests: readonly T[],
  viewer: { subject: string; role: ProjectRole }
): T[] => requests.filter((request) => isTeam(viewer.role) || request.askedBy === viewer.subject);

/** What an ask is called on its card: its title, else its first words. */
export const askTitle = (ask: Pick<RequestView, 'title' | 'text'>): string =>
  ask.title ?? ask.text ?? 'An ask that cannot be read right now';

/** `{ question, answer }` for the FAQ; a change may give either. */
export function readFaq(
  body: unknown,
  { whole }: { whole: boolean }
): Read<{ question?: string; answer?: string }> {
  if (!isRecord(body)) return { ok: false, error: 'Write the question and its answer.' };
  const question = words(body.question, REQUEST_TITLE_MAX_CHARS);
  const answer = words(body.answer, FAQ_MAX_CHARS);
  if (whole && (!question || !answer))
    return { ok: false, error: 'Write the question and its answer.' };
  if (body.question !== undefined && !question)
    return { ok: false, error: 'The question cannot be empty.' };
  if (body.answer !== undefined && !answer)
    return { ok: false, error: 'The answer cannot be empty.' };
  if (!question && !answer) return { ok: false, error: 'Nothing to change.' };
  return { ok: true, value: { ...(question ? { question } : {}), ...(answer ? { answer } : {}) } };
}

/** How many of a project's requests are waiting on whoever runs the plan. */
export const openRequests = (requests: readonly RequestView[]): number =>
  requests.filter((request) => request.status === 'open').length;

const list = (label: string, items: readonly string[]): string[] =>
  items.length > 0 ? [`${label}:`, ...items.map((item) => `- ${item}`)] : [];

type Asked = Pick<
  ProjectView,
  'name' | 'goal' | 'targetDate' | 'myRole' | 'members' | 'bots' | 'milestones' | 'charters'
> & {
  requests: readonly RequestView[];
  files: readonly ProjectFileView[];
  updates?: readonly { status: string; text: string | null; periodEnd: string }[];
  risks?: readonly RiskView[];
  faqs?: readonly FaqView[];
  decisions?: readonly Pick<DecisionView, 'title' | 'status' | 'reason'>[];
  closed?: Pick<ClosedView, 'as' | 'note'> | null;
};

/**
 * What the assistant is told about the project in a chat about it, as
 * the person asking sees it today. Rebuilt each turn, so it answers
 * from the plan as it stands.
 */
export function askBrief(project: Asked, asker: { subject: string; name: string }): string {
  const nameOf = (subject: string | null): string =>
    subject === null
      ? 'nobody yet'
      : (project.members.find((member) => member.subject === subject)?.name ?? 'someone who left');
  const reading = readsAlong(project.myRole);
  const charter = charterInForce(project.charters);
  const text = charter?.text ?? null;
  const lines: string[] = [
    `This chat is about the project "${project.name}". You are its assistant: answer from what is written below and from the project's files, and say so plainly when the project does not say.`,
    `You are talking with ${asker.name}, who is on the project as ${ROLE_LABEL[project.myRole].toLowerCase()}.`,
    'Answer first from the FAQ below when it covers the question.',
    reading
      ? `A ${ROLE_LABEL[project.myRole].toLowerCase()} reads the project and does not hand out or change work.`
      : 'What they may change themselves, the project tools change.',
    'When they want something of the project that is not theirs to change, or ask what the project does not answer, help them make it specific first: what exactly, why, and by when. Once it is specific enough for the team to act on, offer to raise it, and only when they say yes call project_send_request with a short title, whether it is a question or a request, and the ask in their words. It goes to the team under Asks; never say it has been agreed to.',
    '',
    `Goal: ${project.goal ?? 'not written down'}`,
    `Needs to be done by: ${project.targetDate ?? 'no date set'}`,
    '',
    'People:',
    ...project.members.map(
      (member) =>
        `- ${member.name}: ${ROLE_LABEL[member.role]}${member.sponsor ? ', sponsor' : ''}${member.note ? ` (${member.note})` : ''}`
    ),
    ...(project.bots.length > 0
      ? [
          'Bots:',
          ...project.bots.map(
            (bot) =>
              `- ${bot.name}, working for ${nameOf(bot.broughtBy)}${bot.focus ? `: ${bot.focus}` : ''}`
          ),
        ]
      : []),
    '',
    'Plan:',
    ...(project.milestones.length === 0 ? ['- No milestones yet.'] : []),
    ...project.milestones.flatMap((milestone) => [
      `- ${milestone.name} (${milestone.doneOn ? `done ${milestone.doneOn}` : `due ${milestone.dueDate ?? 'no date'}`})`,
      ...milestone.deliverables.map(
        (deliverable) =>
          `  - ${deliverable.name}: ${STATUS_LABEL[deliverable.status]}${deliverable.blockedReason ? ` (in the way: ${deliverable.blockedReason})` : ''}, ${nameOf(deliverable.ownerSubject)}${deliverable.dueDate ? `, due ${deliverable.dueDate}` : ''}`
      ),
    ]),
    '',
    ...(!seesInside(project.myRole)
      ? []
      : text
        ? [
            `Charter (version ${charter?.version ?? 1}, approved):`,
            ...(text.why ? [`Why: ${text.why}`] : []),
            ...CHARTER_LISTS.flatMap(({ key, label }) => list(label, text[key])),
          ]
        : ['Charter: none approved yet.']),
  ];
  if (project.closed)
    lines.push(
      '',
      `The project is ${project.closed.as}${project.closed.note ? `: ${project.closed.note}` : '.'} Nothing on it changes until its project manager opens it again.`
    );
  const risks = openRisks(project.risks ?? []).filter((risk) => risk.title !== null);
  if (risks.length > 0)
    lines.push(
      '',
      'Open risks:',
      ...risks.map((risk) => {
        const on = touches(risk, project.milestones);
        return `- ${risk.title} (${riskLevel(risk.severity, risk.likelihood)}: ${madeOf(risk)}; touches ${on.length > 0 ? on.join(', ') : 'the whole project'}${risk.plan ? `; doing about it: ${risk.plan}` : ''})`;
      })
    );
  const requests = project.requests.filter((request) => request.text !== null);
  if (requests.length > 0)
    lines.push(
      '',
      'Asks:',
      ...requests.map(
        (request) =>
          `- ${ASK_KIND_LABEL[request.kind]} from ${nameOf(request.askedBy)}: ${request.title ? `${request.title}. ` : ''}${request.text} (${REQUEST_STATUS_LABEL[request.status].toLowerCase()}${request.note ? `: ${request.note}` : ''})`
      )
    );
  const faqs = (project.faqs ?? []).filter((faq) => faq.question !== null && faq.answer !== null);
  if (faqs.length > 0)
    lines.push('', 'FAQ:', ...faqs.map((faq) => `- ${faq.question} ${faq.answer}`));
  const decisions = (project.decisions ?? []).filter((decision) => decision.title !== null);
  if (decisions.length > 0)
    lines.push(
      '',
      'Decisions:',
      ...decisions.map(
        (decision) =>
          `- ${decision.title}: ${DECISION_STATUS_LABEL[decision.status].toLowerCase()}${decision.reason ? ` (${decision.reason})` : ''}`
      )
    );
  const update = (project.updates ?? []).find(
    (item) => item.status === 'posted' && item.text !== null
  );
  if (update)
    lines.push(
      '',
      `Latest update posted to the project (to ${update.periodEnd}):`,
      update.text ?? ''
    );
  if (project.files.length > 0)
    lines.push(
      '',
      'Files (read one with project_read_file):',
      ...project.files.map((file) => `- ${file.filename}`)
    );
  return lines.join('\n');
}
