/**
 * What a report or a rating may hold, and how it is shaped before it is
 * stored — pure, so the routes, the forms and the tests agree.
 *
 * A report is context for an administrator, in the clear. Nothing of a chat
 * goes into one unless the person ticked the box that says so; what always
 * goes is content-free: which chat and reply, which model, which tools.
 */

import { isRecord, isString } from '@renkei/guards';
import type { ReportRating } from '@renkei/db';

/** The most a person may write in a report or beside a rating. */
export const REPORT_COMMENT_MAX = 4_000;
/** The most of a reply, or of the question before it, that is attached. */
export const REPORT_TEXT_MAX = 20_000;
/** How far back "my recent activity" reaches, and how many lines of it. */
export const REPORT_ACTIVITY_MS = 30 * 60_000;
export const REPORT_ACTIVITY_LINES = 50;
const TOOLS_MAX = 50;

export interface ActivityLine {
  at: string;
  level: string;
  message: string;
  component?: string;
}

/** What an issue carries beside its words. */
export interface IssueDetails {
  browser?: string;
  /** The person's own warnings and errors of the last half hour, newest first; present only when they attached them. */
  activity?: ActivityLine[];
}

/** What a rating carries beside its thumb. */
export interface RatingDetails {
  tools?: string[];
  /** Present only when the person attached them. */
  prompt?: string;
  reply?: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function text(value: unknown, max: number): string {
  return isString(value) ? value.trim().slice(0, max) : '';
}

/** A path of this app, or null: a report never stores an address somewhere else. */
export function pagePath(value: unknown): string | null {
  const raw = text(value, 500);
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function chatIdOf(value: unknown): string | null {
  return isString(value) && UUID.test(value) ? value : null;
}

export interface IssueRequest {
  comment: string;
  page: string | null;
  includeActivity: boolean;
  browser: string | null;
}

export function parseIssue(body: unknown): Parsed<IssueRequest> {
  const raw = isRecord(body) ? body : {};
  const comment = text(raw.comment, REPORT_COMMENT_MAX);
  if (!comment) return { ok: false, error: 'Say what went wrong.' };
  return {
    ok: true,
    value: {
      comment,
      page: pagePath(raw.page),
      includeActivity: raw.includeActivity === true,
      browser: text(raw.browser, 300) || null,
    },
  };
}

export interface RatingRequest {
  chatId: string;
  turnKey: string;
  rating: ReportRating;
  comment: string | null;
  model: string | null;
  details: RatingDetails;
}

export function parseRating(body: unknown): Parsed<RatingRequest> {
  const raw = isRecord(body) ? body : {};
  const chatId = chatIdOf(raw.chatId);
  const turnKey = text(raw.turnKey, 200);
  if (!chatId || !turnKey) return { ok: false, error: 'Which reply is not said.' };
  if (raw.rating !== 'up' && raw.rating !== 'down') {
    return { ok: false, error: 'A rating is up or down.' };
  }
  const tools = Array.isArray(raw.tools)
    ? [...new Set(raw.tools.filter(isString).map((name) => name.slice(0, 200)))].slice(0, TOOLS_MAX)
    : [];
  const include = raw.includeText === true;
  const prompt = include ? text(raw.prompt, REPORT_TEXT_MAX) : '';
  const reply = include ? text(raw.reply, REPORT_TEXT_MAX) : '';
  return {
    ok: true,
    value: {
      chatId,
      turnKey,
      rating: raw.rating,
      comment: text(raw.comment, REPORT_COMMENT_MAX) || null,
      model: text(raw.model, 200) || null,
      details: {
        ...(tools.length > 0 ? { tools } : {}),
        ...(prompt ? { prompt } : {}),
        ...(reply ? { reply } : {}),
      },
    },
  };
}

/** Read stored details back, whatever jsonb hands over. */
export function issueDetailsOf(stored: unknown): IssueDetails {
  const raw = isRecord(stored) ? stored : {};
  const activity = Array.isArray(raw.activity)
    ? raw.activity.flatMap((line): ActivityLine[] =>
        isRecord(line) && isString(line.at) && isString(line.level) && isString(line.message)
          ? [
              {
                at: line.at,
                level: line.level,
                message: line.message,
                ...(isString(line.component) ? { component: line.component } : {}),
              },
            ]
          : []
      )
    : undefined;
  return {
    ...(isString(raw.browser) ? { browser: raw.browser } : {}),
    ...(activity ? { activity } : {}),
  };
}

export function ratingDetailsOf(stored: unknown): RatingDetails {
  const raw = isRecord(stored) ? stored : {};
  const tools = Array.isArray(raw.tools) ? raw.tools.filter(isString) : [];
  return {
    ...(tools.length > 0 ? { tools } : {}),
    ...(isString(raw.prompt) ? { prompt: raw.prompt } : {}),
    ...(isString(raw.reply) ? { reply: raw.reply } : {}),
  };
}
