'use client';

/**
 * Has a bot's instructions written again for a job and saves them: the
 * calls behind "Its job" under its name (job-editor.tsx) and "Write
 * them again from its job" (instructions-editor.tsx). What each answer
 * leads to is rewrite.model.ts; this starts the drafting job, asks about
 * it until it is done, saves what it wrote, and has the page read the bot
 * again.
 */

import { useCallback, useReducer, useRef } from 'react';
import { isRecord, isString } from '@renkei/guards';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { clientLogger } from '@/lib/client-logger';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  DRAFT_POLL_MS,
  INITIAL,
  draftRequestOf,
  reducer,
  saveBodyOf,
  type RewriteAction,
  type RewriteState,
} from './rewrite.model';

/** A draft as its route answers: where it has got to and, once done, what it wrote. */
function draftOf(answer: unknown): { status: string; result: unknown } | null {
  if (!isRecord(answer) || !isRecord(answer.draft)) return null;
  const draft = answer.draft;
  return isString(draft.status) ? { status: draft.status, result: draft.result } : null;
}

export function useRewrite(
  agent: StoredAgent,
  /** Each watch that is on, in a few words, for the drafting request. */
  watchLines: readonly string[]
): {
  state: RewriteState;
  dispatch: (action: RewriteAction) => void;
  /** Save the job as typed, or (with a job handed in) write the instructions again for it. */
  rewrite: (job?: string) => Promise<void>;
  pending: boolean;
} {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  // The state as this run of `rewrite` has folded it: the calls below span
  // many renders, and each step has to be decided on the latest.
  const latest = useRef(state);
  latest.current = state;
  // The bot as the page last drew it. Writing the instructions takes a
  // while, and the save replaces the whole bot: something saved elsewhere on
  // the page in the meantime (a schedule) has to ride along, so the save is
  // built on the bot as it stands then, not as it stood at the press.
  const drawn = useRef(agent);
  drawn.current = agent;

  const rewrite = useCallback(
    async (job?: string) => {
      let current = latest.current;
      const step = (action: RewriteAction) => {
        current = reducer(current, action);
        dispatch(action);
      };
      step(job === undefined ? { type: 'submitted' } : { type: 'submitted', job });
      if (current.phase !== 'drafting') return;

      const started = await sendJsonFull(
        '/api/agents/draft',
        'POST',
        draftRequestOf(agent, current, watchLines)
      );
      const draftId =
        isRecord(started.data) && isString(started.data.draftId) ? started.data.draftId : null;
      if (started.error || !draftId) {
        clientLogger.warn(
          'agents/job',
          'the instructions could not be sent to be written again',
          started.error ?? undefined,
          {
            agentId: agent.id,
          }
        );
        step({
          type: 'draftRefused',
          message: started.error ?? 'Its instructions could not be written again just now.',
        });
        return;
      }

      while (current.phase === 'drafting') {
        await new Promise((resolve) => setTimeout(resolve, DRAFT_POLL_MS));
        const answer = await getJson<unknown>(`/api/agents/draft/${draftId}`);
        const draft = draftOf(answer.data);
        if (!draft || draft.status === 'queued' || draft.status === 'running') {
          step({ type: 'draftPending' });
        } else if (draft.status === 'failed') {
          clientLogger.warn('agents/job', 'writing the instructions again failed', undefined, {
            agentId: agent.id,
            draftId,
          });
          step({ type: 'draftFailed' });
        } else {
          step({ type: 'draftArrived', result: draft.result });
          // Used here, so it is not offered again as a draft waiting.
          void fetch(`/api/agents/draft/${draftId}/consume`, { method: 'POST' });
        }
      }

      const body = saveBodyOf(drawn.current, current);
      if (current.phase !== 'saving' || !body) return;
      const saved = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
      if (saved.error) {
        step({
          type: 'saveFailed',
          message: saveRefusal(saved.data, 'Its new instructions could not be saved.'),
        });
        return;
      }
      step({ type: 'saved' });
      refresh();
    },
    [agent, watchLines, refresh]
  );

  return { state, dispatch, rewrite, pending };
}
