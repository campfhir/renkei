/**
 * Rating a reply: thumbs up or down under it, with a comment if the person
 * has one. The rating is saved the moment a thumb is pressed; pressing the
 * same thumb again takes it back. A comment, and whether the reply and the
 * question go with it, are added afterwards from a small dialog: thumbs
 * down opens it, thumbs up leaves it one press away.
 *
 * Pure: the component (reply-rating.tsx) makes the calls and dispatches
 * what the person did and what the server answered.
 */

import { isRecord, isString } from '@renkei/guards';
import type { ChatMessageView } from '@/lib/chat/views';

export type Thumb = 'up' | 'down';

/** The reply being rated, as the request names it. */
export interface RatedReply {
  chatId: string;
  turnKey: string;
  model: string | null;
  /** The tools the reply called, each once, in the order first called. */
  tools: string[];
  /** The question before it and the reply's prose: sent only when the person says so. */
  prompt: string;
  reply: string;
}

/** What a turn's rows say about the reply: its model and the tools it called. */
export function ratedReply(input: {
  chatId: string;
  turnKey: string;
  replies: Pick<ChatMessageView, 'model' | 'blocks'>[];
  prompt: string;
  reply: string;
}): RatedReply {
  const tools: string[] = [];
  for (const row of input.replies) {
    for (const block of row.blocks) {
      if (block.type === 'tool_use' && !tools.includes(block.name)) tools.push(block.name);
    }
  }
  return {
    chatId: input.chatId,
    turnKey: input.turnKey,
    model: input.replies.find((row) => row.model)?.model ?? null,
    tools,
    prompt: input.prompt,
    reply: input.reply,
  };
}

export interface ReplyRatingState {
  /** The thumb that stands, as last pressed (shown before the server answers). */
  thumb: Thumb | null;
  /** The thumb the server last confirmed: what a failed save falls back to. */
  confirmed: Thumb | null;
  saving: boolean;
  /** The comment dialog, while open. */
  form: { comment: string; includeText: boolean; sending: boolean } | null;
  error: string | null;
}

export const initialReplyRating: ReplyRatingState = {
  thumb: null,
  confirmed: null,
  saving: false,
  form: null,
  error: null,
};

export type ReplyRatingAction =
  /** The person's earlier rating of this reply, read with the chat. */
  | { type: 'loaded'; thumb: Thumb | null }
  | { type: 'pressed'; thumb: Thumb }
  /** The press was saved (or the rating taken back). */
  | { type: 'saved' }
  | { type: 'saveFailed'; error: string }
  | { type: 'commentOpened' }
  | { type: 'commentChanged'; comment: string }
  | { type: 'includeTextChanged'; on: boolean }
  | { type: 'commentClosed' }
  | { type: 'commentSent' }
  | { type: 'commentAnswered'; ok: true }
  | { type: 'commentAnswered'; ok: false; error: string };

const EMPTY_FORM = { comment: '', includeText: false, sending: false };

export function replyRatingReducer(
  state: ReplyRatingState,
  action: ReplyRatingAction
): ReplyRatingState {
  switch (action.type) {
    case 'loaded':
      // What the person pressed since the page loaded outranks what was read.
      return state.saving || state.thumb !== state.confirmed
        ? state
        : { ...state, thumb: action.thumb, confirmed: action.thumb };
    case 'pressed': {
      if (state.saving) return state;
      const thumb = state.thumb === action.thumb ? null : action.thumb;
      return {
        ...state,
        thumb,
        saving: true,
        error: null,
        // Thumbs down asks what was wrong; the rating is saved either way.
        form: thumb === 'down' ? EMPTY_FORM : null,
      };
    }
    case 'saved':
      return { ...state, saving: false, confirmed: state.thumb };
    case 'saveFailed':
      return { ...state, saving: false, thumb: state.confirmed, form: null, error: action.error };
    case 'commentOpened':
      return state.thumb ? { ...state, form: EMPTY_FORM, error: null } : state;
    case 'commentChanged':
      return state.form ? { ...state, form: { ...state.form, comment: action.comment } } : state;
    case 'includeTextChanged':
      return state.form ? { ...state, form: { ...state.form, includeText: action.on } } : state;
    case 'commentClosed':
      return { ...state, form: null };
    case 'commentSent':
      return state.form ? { ...state, form: { ...state.form, sending: true }, error: null } : state;
    case 'commentAnswered':
      if (!state.form) return state;
      return action.ok
        ? { ...state, form: null }
        : { ...state, form: { ...state.form, sending: false }, error: action.error };
  }
}

/** What a press asks of the server: save this thumb, or take the rating back. */
export function pressRequest(
  state: ReplyRatingState,
  thumb: Thumb
): { kind: 'rate'; thumb: Thumb } | { kind: 'unrate' } | null {
  if (state.saving) return null;
  return state.thumb === thumb ? { kind: 'unrate' } : { kind: 'rate', thumb };
}

/** The body of a rating: content-free unless the person attached the text. */
export function ratingBody(
  reply: RatedReply,
  thumb: Thumb,
  form: { comment: string; includeText: boolean } | null
): Record<string, unknown> {
  const include = form?.includeText === true;
  return {
    chatId: reply.chatId,
    turnKey: reply.turnKey,
    rating: thumb,
    model: reply.model,
    tools: reply.tools,
    comment: form?.comment.trim() ?? '',
    includeText: include,
    ...(include ? { prompt: reply.prompt, reply: reply.reply } : {}),
  };
}

/** Send is for something to send: words, or the reply attached. */
export function canSendComment(state: ReplyRatingState): boolean {
  const form = state.form;
  if (!form || form.sending || !state.thumb) return false;
  return form.comment.trim() !== '' || form.includeText;
}

/** A person's ratings in a chat as the thread reads them: by turn. */
export function ratingsByTurn(rows: unknown): Map<string, Thumb> {
  const map = new Map<string, Thumb>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (!isRecord(row) || !isString(row.turnKey)) continue;
    if (row.rating === 'up' || row.rating === 'down') map.set(row.turnKey, row.rating);
  }
  return map;
}
