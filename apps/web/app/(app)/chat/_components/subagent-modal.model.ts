import type { SubagentRunView } from '@/lib/chat/subagent-runs';

const NOT_RECORDED = 'No such helper bot run';

export interface SubagentModalState {
  run: SubagentRunView | null;
  /** invariant: the delegating call has not started its run yet: wait, and ask again. */
  queued: boolean;

  error: string | null;
  /**
   * invariant: "asked" is not stopped: the sub-agent stops at its next
   * step, so the run still reads "working" for a moment after.
   */
  stop: 'idle' | 'stopping' | 'asked';

  stopError: string | null;
}

export type SubagentModalAction =
  | { type: 'loaded'; run: SubagentRunView }
  /** invariant: `notStarted` says the delegating call is still waiting its turn. */
  | { type: 'loadFailed'; message: string | null; notStarted: boolean }
  | { type: 'stopPressed' }
  | { type: 'stopAsked' }
  | { type: 'stopRefused'; message: string };

export const initialSubagentModal: SubagentModalState = {
  run: null,
  queued: false,
  error: null,
  stop: 'idle',
  stopError: null,
};

export function subagentModalReducer(
  state: SubagentModalState,
  action: SubagentModalAction
): SubagentModalState {
  switch (action.type) {
    case 'loaded':
      return {
        ...state,
        run: action.run,
        queued: false,
        error: null,
        // why: a run that has ended has nothing left to stop.
        ...(action.run.status === 'running' ? {} : { stop: 'idle' as const, stopError: null }),
      };
    case 'loadFailed':
      if (action.message === NOT_RECORDED && action.notStarted) {
        return { ...state, queued: true, error: null };
      }
      return {
        ...state,
        queued: false,
        error:
          action.message === NOT_RECORDED
            ? 'This helper bot’s run was not recorded — it ran before runs were kept, or its turn was removed.'
            : (action.message ?? 'The helper bot’s run could not be read.'),
      };
    case 'stopPressed':
      return canStop(state, true) ? { ...state, stop: 'stopping', stopError: null } : state;
    case 'stopAsked':
      return { ...state, stop: 'asked', stopError: null };
    case 'stopRefused':
      return { ...state, stop: 'idle', stopError: action.message };
  }
}

export function keepsAsking(state: SubagentModalState): boolean {
  return state.error === null && (state.queued || state.run?.status === 'running');
}

export function showsStop(state: SubagentModalState, isOwner: boolean): boolean {
  return isOwner && state.error === null && state.run?.status === 'running';
}

export function canStop(state: SubagentModalState, isOwner: boolean): boolean {
  return showsStop(state, isOwner) && state.stop === 'idle';
}

export function stopLabel(state: SubagentModalState): string {
  return state.stop === 'idle' ? 'Stop helper bot' : 'Stopping…';
}

export function statusWord(run: Pick<SubagentRunView, 'status'>): string {
  switch (run.status) {
    case 'running':
      return 'working';
    case 'completed':
      return 'done';
    case 'failed':
      return 'failed';
    case 'interrupted':
      return 'stopped';
  }
}
