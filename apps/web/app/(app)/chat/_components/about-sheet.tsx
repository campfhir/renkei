'use client';

/**
 * The questions about you, in a dialog over whatever the person was doing:
 * a short conversation of its own (lib/context/interview.ts) in which the
 * model asks with forms, follows up, and saves what it learned. It is the
 * chat's own thread and form card, with a one-line box under them; what it
 * opens with and what counts as saved is about-interview.model.ts.
 */

import { useEffect, useRef } from 'react';
import { Button, Input, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import MessageList from './message-list';
import {
  canAnswer,
  canSend,
  canType,
  interviewRunning,
  savesSinceOpen,
} from './about-interview.model';
import { useAboutInterview } from './use-about-interview';

export default function AboutSheet({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  /** The conversation saved the person's document. */
  onSaved: () => void;
}) {
  const { state, typed, send } = useAboutInterview();
  // Told once per save, whatever the caller's function is on this render.
  const saves = savesSinceOpen(state);
  const told = useRef(onSaved);
  told.current = onSaved;
  useEffect(() => {
    if (saves > 0) told.current();
  }, [saves]);

  return (
    <Modal title="About you" onClose={onClose} size="lg" flush>
      <div className="flex h-[min(70vh,36rem)] flex-col border-t border-gray-200 dark:border-gray-800">
        {state.phase === 'failed' ? (
          <div className="p-4">
            <Notice tone="error">
              The questions could not be opened. Close this and try again.
            </Notice>
          </div>
        ) : state.chatId ? (
          <MessageList
            chatId={state.chatId}
            messages={state.thread.messages}
            pendingToolCalls={state.thread.pendingToolCalls}
            running={interviewRunning(state)}
            turn={state.thread.turn}
            compaction={state.thread.compaction}
            artifacts={state.thread.artifacts}
            empty={null}
            promptActions={null}
            onAnswerForm={canAnswer(state) ? send : null}
          />
        ) : (
          <p role="status" className="p-4 text-sm text-gray-500 dark:text-gray-400">
            Opening…
          </p>
        )}
        {state.problem ? (
          <div className="px-4 pb-2">
            <Notice tone="error">{state.problem}</Notice>
          </div>
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canSend(state)) void send(state.draft.trim());
          }}
          className="flex items-center gap-2 border-t border-gray-200 p-3 dark:border-gray-800"
        >
          <Input
            aria-label="Message"
            value={state.draft}
            onChange={(event) => typed(event.target.value)}
            disabled={!canType(state)}
            placeholder="Add something in your own words"
            className="min-w-0 flex-1"
          />
          <Button type="submit" disabled={!canSend(state)}>
            Send
          </Button>
        </form>
      </div>
    </Modal>
  );
}
