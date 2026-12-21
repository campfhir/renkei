'use client';

/**
 * The calls behind "Change what it does" (change-what-it-does.tsx): has
 * a bot's instructions revised for what its owner asked, asks about that
 * drafting job until it is done, and saves the revision when the person
 * takes it. What each answer leads to is change.model.ts.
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
  type ChangeAction,
  type ChangeState,
} from './change.model';

/** A draft as its route answers: where it has got to and, once done, what it wrote. */
function draftOf(answer: unknown): { status: string; result: unknown } | null {
  if (!isRecord(answer) || !isRecord(answer.draft)) return null;
  const draft = answer.draft;
  return isString(draft.status) ? { status: draft.status, result: draft.result } : null;
}

export function useChange(
  agent: StoredAgent,
  /** Each watch that is on, in a few words, for the drafting request. */
  watchLines: readonly string[]
): {
  state: ChangeState;
  dispatch: (action: ChangeAction) => void;
  /** Update: has the instructions revised for what is typed, then shows the revision. */
  revise: () => Promise<void>;
  /** Save changes: saves the revision on screen. */
  save: () => Promise<void>;
  pending: boolean;
} {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  // The state as a run of `revise` or `save` has folded it: the calls
  // below span many renders, and each step has to be decided on the latest.
  const latest = useRef(state);
  latest.current = state;
  // The bot as the page last drew it. The save replaces the whole bot, and
  // a revision can sit on screen a while: something saved elsewhere on the
  // page in the meantime (a schedule) has to ride along, so the save is
  // built on the bot as it stands then, not as it stood at the press.
  const drawn = useRef(agent);
  drawn.current = agent;

  const revise = useCallback(async () => {
    let current = latest.current;
    const step = (action: ChangeAction) => {
      current = reducer(current, action);
      dispatch(action);
    };
    step({ type: 'submitted' });
    if (current.phase !== 'drafting') return;

    const started = await sendJsonFull(
      '/api/agents/draft',
      'POST',
      draftRequestOf(drawn.current, current, watchLines)
    );
    const draftId =
      isRecord(started.data) && isString(started.data.draftId) ? started.data.draftId : null;
    if (started.error || !draftId) {
      clientLogger.warn(
        'agents/change',
        'the change to the instructions could not be sent to be drafted',
        started.error ?? undefined,
        { agentId: agent.id }
      );
      step({
        type: 'draftRefused',
        message: started.error ?? 'Its instructions could not be revised just now.',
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
        clientLogger.warn('agents/change', 'revising the instructions failed', undefined, {
          agentId: agent.id,
          draftId,
        });
        step({ type: 'draftFailed' });
      } else {
        step({ type: 'draftArrived', result: draft.result });
        // Read here, so it is not offered again as a draft waiting.
        void fetch(`/api/agents/draft/${draftId}/consume`, { method: 'POST' });
      }
    }
  }, [agent.id, watchLines]);

  const save = useCallback(async () => {
    const body = saveBodyOf(drawn.current, latest.current);
    if (latest.current.phase !== 'reviewing' || !body) return;
    dispatch({ type: 'saveStarted' });
    const saved = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (saved.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(saved.data, 'Its new instructions could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  }, [agent.id, refresh]);

  return { state, dispatch, revise, save, pending };
}
