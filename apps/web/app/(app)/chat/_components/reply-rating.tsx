'use client';

/**
 * Thumbs up and down under a reply (reply-rating.model.ts says what a
 * press does). The rating goes to the organization's administrators.
 */

import { useEffect, useReducer } from 'react';
import { Button, Notice, Textarea } from '@renkei/ui';
import { isRecord, isString } from '@renkei/guards';
import { Icon, ICONS } from '@/components/icons';
import Modal from '@/components/modal';
import { REPLY_ACTION_CLASS } from './listen-button';
import {
  canSendComment,
  initialReplyRating,
  pressRequest,
  ratingBody,
  replyRatingReducer,
  type RatedReply,
  type Thumb,
} from './reply-rating.model';

const NOT_SAVED = 'Your rating was not saved. Try again in a moment.';

async function refusal(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return isRecord(body) && isString(body.error) ? body.error : NOT_SAVED;
}

export default function ReplyRating({
  reply,
  rated,
}: {
  reply: RatedReply;
  /** Their earlier rating of this reply, once read. */
  rated: Thumb | null;
}) {
  const [state, dispatch] = useReducer(replyRatingReducer, initialReplyRating);

  useEffect(() => {
    dispatch({ type: 'loaded', thumb: rated });
  }, [rated]);

  async function press(thumb: Thumb) {
    const request = pressRequest(state, thumb);
    if (!request) return;
    dispatch({ type: 'pressed', thumb });
    try {
      const response =
        request.kind === 'rate'
          ? await fetch('/api/reports/ratings', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(ratingBody(reply, request.thumb, null)),
            })
          : await fetch(
              `/api/reports/ratings?chatId=${encodeURIComponent(reply.chatId)}&turnKey=${encodeURIComponent(reply.turnKey)}`,
              { method: 'DELETE' }
            );
      if (response.ok) dispatch({ type: 'saved' });
      else dispatch({ type: 'saveFailed', error: await refusal(response) });
    } catch {
      dispatch({ type: 'saveFailed', error: NOT_SAVED });
    }
  }

  async function sendComment() {
    if (!canSendComment(state) || !state.thumb) return;
    dispatch({ type: 'commentSent' });
    try {
      const response = await fetch('/api/reports/ratings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ratingBody(reply, state.thumb, state.form)),
      });
      if (response.ok) dispatch({ type: 'commentAnswered', ok: true });
      else dispatch({ type: 'commentAnswered', ok: false, error: await refusal(response) });
    } catch {
      dispatch({ type: 'commentAnswered', ok: false, error: NOT_SAVED });
    }
  }

  const pressed = 'text-blue-700 dark:text-blue-300';
  return (
    <>
      <button
        type="button"
        aria-label="Good reply"
        aria-pressed={state.thumb === 'up'}
        title="Good reply"
        data-testid="reply-thumb-up"
        onClick={() => void press('up')}
        className={`${REPLY_ACTION_CLASS} ${state.thumb === 'up' ? pressed : ''}`}
      >
        <Icon path={ICONS.thumbUp} className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label="Bad reply"
        aria-pressed={state.thumb === 'down'}
        title="Bad reply"
        data-testid="reply-thumb-down"
        onClick={() => void press('down')}
        className={`${REPLY_ACTION_CLASS} ${state.thumb === 'down' ? pressed : ''}`}
      >
        <Icon path={ICONS.thumbDown} className="h-3.5 w-3.5" />
      </button>
      {state.thumb && !state.form ? (
        <button
          type="button"
          data-testid="reply-rating-comment"
          onClick={() => dispatch({ type: 'commentOpened' })}
          className={REPLY_ACTION_CLASS}
        >
          Add a comment
        </button>
      ) : null}
      {state.error && !state.form ? (
        <span role="alert" className="self-center text-red-600 dark:text-red-400">
          {state.error}
        </span>
      ) : null}
      {state.form ? (
        <Modal
          title={state.thumb === 'down' ? 'What went wrong?' : 'What was good?'}
          subtitle="Your rating goes to your organization’s administrators."
          size="sm"
          onClose={() => dispatch({ type: 'commentClosed' })}
        >
          <div className="space-y-3" data-testid="reply-rating-form">
            <Textarea
              rows={4}
              autoFocus
              aria-label="Comment"
              placeholder="Optional"
              value={state.form.comment}
              onChange={(event) =>
                dispatch({ type: 'commentChanged', comment: event.target.value })
              }
            />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={state.form.includeText}
                onChange={(event) =>
                  dispatch({ type: 'includeTextChanged', on: event.target.checked })
                }
              />
              <span className="min-w-0">Include this reply and my question</span>
            </label>
            {state.error ? <Notice tone="error">{state.error}</Notice> : null}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => dispatch({ type: 'commentClosed' })}>
                Not now
              </Button>
              <Button
                data-testid="reply-rating-send"
                disabled={!canSendComment(state)}
                onClick={() => void sendComment()}
              >
                Send
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
