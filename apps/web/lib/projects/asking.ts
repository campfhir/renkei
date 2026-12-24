/**
 * Asking about a project, and asking for something on it.
 *
 * Anyone on a project asks its assistant about it: a chat whose
 * assistant is told the plan, the charter, who is on it and what files
 * it holds (`askBrief`). A stakeholder's chat can do nothing else; for
 * the others the assistant can also make the changes they may make.
 *
 * Nobody hands out work by asking. What a person wants done is a
 * _request_: a few words that whoever runs the plan takes on as a
 * deliverable (given to a person, as work always is), answers with a
 * note, or declines. It becomes nothing by itself.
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
import { canChangePlan, ROLE_LABEL, STATUS_LABEL, type ProjectRole } from './roles';

export const REQUEST_MAX_CHARS = 1_000;
export const REQUEST_NOTE_MAX_CHARS = 1_000;
export const REQUEST_NAME_MAX_CHARS = 200;

export const REQUEST_STATUSES = ['open', 'accepted', 'answered', 'declined'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const isRequestStatus = (value: unknown): value is RequestStatus =>
  REQUEST_STATUSES.some((status) => status === value);

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  open: 'Waiting for an answer',
  accepted: 'Taken on',
  answered: 'Answered',
  declined: 'Declined',
};

/** A request as the screens show it. */
export interface RequestView {
  id: string;
  askedBy: string;
  /** What was asked; null while the project's key does not open. */
  text: string | null;
  status: RequestStatus;
  answeredBy: string | null;
  answeredAt: string | null;
  note: string | null;
  /** The deliverable it became, while that exists. */
  deliverableId: string | null;
  askedAt: string;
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

/** Everyone who does work keeps the project's files; a stakeholder reads them. */
export const canKeepFiles = (role: ProjectRole): boolean => role !== 'stakeholder';

/** A quick question is nobody's but the asker's; a kept conversation is also the project manager's. */
export const readsAsk = (
  ask: { ownerSubject: string; temporary: boolean },
  viewer: { subject: string; role: ProjectRole }
): boolean => ask.ownerSubject === viewer.subject || (viewer.role === 'manager' && !ask.temporary);

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const words = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null;

/** `{ request }`: what the person is asking for. */
export function readRequest(body: unknown): Read<string> {
  const request = isRecord(body) ? words(body.request, REQUEST_MAX_CHARS) : null;
  return request
    ? { ok: true, value: request }
    : { ok: false, error: 'Say what you are asking for.' };
}

export type RequestAnswer =
  | { kind: 'accept'; name: string; milestoneId: string; note: string | null }
  | { kind: 'answer'; note: string }
  | { kind: 'decline'; note: string };

/**
 * `{ answer: 'accept', name, milestoneId, note? }` takes it on as a
 * deliverable; `{ answer: 'answer' | 'decline', note }` says why not, or
 * what the answer is.
 */
export function readRequestAnswer(body: unknown): Read<RequestAnswer> {
  if (!isRecord(body)) return { ok: false, error: 'Say how you answer it.' };
  const note = words(body.note, REQUEST_NOTE_MAX_CHARS);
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
    return { ok: true, value: { kind: body.answer, note } };
  }
  return { ok: false, error: 'Say how you answer it.' };
}

/** The requests a person on the project sees: a stakeholder their own, everyone else all of them. */
export const requestsFor = <T extends { askedBy: string }>(
  requests: readonly T[],
  viewer: { subject: string; role: ProjectRole }
): T[] =>
  requests.filter((request) => viewer.role !== 'stakeholder' || request.askedBy === viewer.subject);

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
  const stakeholder = project.myRole === 'stakeholder';
  const charter = charterInForce(project.charters);
  const text = charter?.text ?? null;
  const lines: string[] = [
    `This chat is about the project "${project.name}". You are its assistant: answer from what is written below and from the project's files, and say so plainly when the project does not say.`,
    `You are talking with ${asker.name}, who is on the project as ${ROLE_LABEL[project.myRole].toLowerCase()}.`,
    stakeholder
      ? 'A stakeholder follows the project and does not hand out or change work. When they want something done or changed, offer to send it as a request with project_send_request: whoever runs the plan answers it. Never say a request has been agreed to. They may also suggest a change to the charter, which waits for the sponsors.'
      : 'When they want something of the project that is not theirs to change, offer to send it as a request with project_send_request; what they may change themselves, the project tools change.',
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
    ...(text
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
      'Requests:',
      ...requests.map(
        (request) =>
          `- ${nameOf(request.askedBy)} asked: ${request.text} (${REQUEST_STATUS_LABEL[request.status].toLowerCase()}${request.note ? `: ${request.note}` : ''})`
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
