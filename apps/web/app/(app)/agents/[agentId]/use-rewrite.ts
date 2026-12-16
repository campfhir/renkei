'use client';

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

function draftOf(answer: unknown): { status: string; result: unknown } | null {
  if (!isRecord(answer) || !isRecord(answer.draft)) return null;
  const draft = answer.draft;
  return isString(draft.status) ? { status: draft.status, result: draft.result } : null;
}

export function useRewrite(
  agent: StoredAgent,
  /** invariant: one line for each watch that is on, for the drafting request. */
  watchLines: readonly string[]
): {
  state: RewriteState;
  dispatch: (action: RewriteAction) => void;
  /**
   * invariant: with no job handed in, saves the job as typed; with one,
   * writes the instructions again for it.
   */
  rewrite: (job?: string) => Promise<void>;
  pending: boolean;
} {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  // why: the calls below span many renders, and each step has to be decided on
  // the latest state as this run of `rewrite` has folded it.
  const latest = useRef(state);
  latest.current = state;
  // why: writing the instructions takes a while, and the save replaces the
  // whole bot. Something saved elsewhere on the page in the meantime (a
  // schedule) has to ride along, so the save is built on the bot as the page
  // last drew it, not as it stood at the press.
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
          // why: used here, so it is not offered again as a draft waiting.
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
