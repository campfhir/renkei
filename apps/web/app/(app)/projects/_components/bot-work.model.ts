import { BOT_TASK_MAX_CHARS, workIsLive, type BotWorkView } from '@/lib/projects/bots';

export interface WorkState {
  /** invariant: oldest first; null until it is loaded. */
  work: BotWorkView[] | null;

  draft: string;
  sending: boolean;
  error: string | null;
}

export type WorkAction =
  | { type: 'loaded'; work: BotWorkView[] }
  | { type: 'typed'; value: string }
  /** invariant: the ask went out. */
  | { type: 'sent' }
  /** invariant: the bot was started on it. */
  | { type: 'asked' }
  | { type: 'failed'; error: string };

export const initWork = (): WorkState => ({ work: null, draft: '', sending: false, error: null });

export function workReducer(state: WorkState, action: WorkAction): WorkState {
  switch (action.type) {
    case 'loaded':
      return { ...state, work: action.work };
    case 'typed':
      return { ...state, draft: action.value, error: null };
    case 'sent':
      return { ...state, sending: true, error: null };
    case 'asked':
      return { ...state, draft: '', sending: false };
    case 'failed':
      return { ...state, sending: false, error: action.error };
  }
}

/** invariant: null while there is nothing to send or one is on its way. */
export function askBody(state: WorkState): { task: string } | null {
  const task = state.draft.trim();
  if (!task || task.length > BOT_TASK_MAX_CHARS || state.sending) return null;
  return { task };
}

/** invariant: true while the bot is still on something. */
export const looksAgain = (state: WorkState): boolean =>
  state.work !== null && workIsLive(state.work);

export const newestFirst = (state: WorkState): BotWorkView[] => [...(state.work ?? [])].reverse();
