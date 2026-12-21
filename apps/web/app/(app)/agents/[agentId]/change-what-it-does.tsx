'use client';

/**
 * "Change what it does": the one way to change a bot in words. The
 * button opens a box that asks what should change; Update has the bot's
 * instructions revised for it, and the revision is shown part by part,
 * with what was put in and taken out, before anything is saved.
 *
 * When Update can be pressed, what is sent, which parts are listed and
 * what a failure leaves on screen are change.model.ts; the calls are
 * use-change.ts.
 */

import { Textarea, buttonClass, cardClass } from '@renkei/ui';
import type { StoredAgent } from '@/lib/agents/store';
import type { DiffPiece } from '@/lib/text-diff';
import {
  canSave,
  canSubmit,
  errorLine,
  isBusy,
  progressLine,
  revisionLine,
  revisionOf,
} from './change.model';
import { useChange } from './use-change';

const PIECE: Record<DiffPiece['kind'], string> = {
  same: '',
  added: 'rounded-sm bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200',
  removed: 'rounded-sm bg-red-100 text-red-900 line-through dark:bg-red-950 dark:text-red-200',
};

/** A piece of a changed part; what was put in or taken out says so to a screen reader too. */
function Piece({ piece }: { piece: DiffPiece }): React.ReactNode {
  if (piece.kind === 'same') return piece.text;
  const Mark = piece.kind === 'added' ? 'ins' : 'del';
  return <Mark className={`no-underline ${PIECE[piece.kind]}`}>{piece.text}</Mark>;
}

export default function ChangeWhatItDoes({
  agent,
  watchLines,
  className = '',
}: {
  agent: StoredAgent;
  watchLines: string[];
  className?: string;
}): React.ReactNode {
  const { state, dispatch, revise, save, pending } = useChange(agent, watchLines);
  const busy = isBusy(state) || pending;
  const progress = progressLine(state);
  const error = errorLine(state);
  const revision = revisionOf(state, agent.instructions);

  if (state.phase === 'closed') {
    return (
      <div className={className}>
        <button
          type="button"
          onClick={() => dispatch({ type: 'opened' })}
          className={buttonClass('secondary', 'sm')}
        >
          Change what it does
        </button>
        {state.done ? (
          <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-400">
            Saved. It works from the new instructions on its next task.
          </p>
        ) : null}
      </div>
    );
  }

  if (revision) {
    return (
      <section aria-label="What would change" className={`${cardClass()} ${className}`}>
        <h3 className="text-sm font-semibold">Here is what would change</h3>
        <div className="mt-2 max-h-[60vh] space-y-3 overflow-y-auto">
          {revision.changed.map((part) => (
            <div key={part.heading}>
              <h4 className="text-sm font-semibold">{part.heading}</h4>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-gray-300">
                {part.pieces.map((piece, index) => (
                  <Piece key={index} piece={piece} />
                ))}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{revisionLine(revision)}</p>
        {progress ? (
          <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-400">
            {progress}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => dispatch({ type: 'closed' })}
            className={buttonClass('secondary', 'sm')}
          >
            Discard
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => dispatch({ type: 'askedAgain' })}
            className={buttonClass('secondary', 'sm')}
          >
            Ask for something else
          </button>
          <button
            type="button"
            disabled={!canSave(state, agent.instructions) || pending}
            onClick={() => void save()}
            className={buttonClass('primary', 'sm')}
          >
            Save changes
          </button>
        </div>
      </section>
    );
  }

  return (
    <form
      aria-label="Change what it does"
      className={`${cardClass()} ${className}`}
      onSubmit={(event) => {
        event.preventDefault();
        void revise();
      }}
    >
      <label className="block">
        <span className="text-sm font-semibold">What should change?</span>
        <Textarea
          className="mt-2"
          rows={3}
          autoFocus
          value={state.text}
          disabled={busy}
          placeholder="Anything over $5,000 should go to Dana instead of me."
          onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
        />
      </label>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Say it the way you would to a coworker. You see what changes before anything is saved.
      </p>
      {progress ? (
        <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-400">
          {progress}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => dispatch({ type: 'closed' })}
          className={buttonClass('secondary', 'sm')}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!canSubmit(state) || pending}
          className={buttonClass('primary', 'sm')}
        >
          Update
        </button>
      </div>
    </form>
  );
}
