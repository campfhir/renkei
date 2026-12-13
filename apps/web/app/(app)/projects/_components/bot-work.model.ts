/**
 * "Work so far" on a deliverable's page (bot-work.tsx): what the
 * deliverable's bot was asked and what it answered, and the box its
 * person asks it from. The component loads the list, sends the ask and
 * looks again while anything is still under way; what Ask sends and
 * when it may be pressed are here.
 */

import { BOT_TASK_MAX_CHARS, workIsLive, type BotWorkView } from '@/lib/projects/bots';

export interface WorkState {
  /** Oldest first; null until it is loaded. */
  work: BotWorkView[] | null;
  /** What the person is typing to the bot. */
  draft: string;
  sending: boolean;
  error: string | null;
}

export type WorkAction =
  | { type: 'loaded'; work: BotWorkView[] }
  | { type: 'typed'; value: string }
  /** The ask went out. */
  | { type: 'sent' }
  /** The bot was started on it. */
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

/** What Ask sends; null while there is nothing to send or one is on its way. */
export function askBody(state: WorkState): { task: string } | null {
  const task = state.draft.trim();
  if (!task || task.length > BOT_TASK_MAX_CHARS || state.sending) return null;
  return { task };
}

/** Whether to look again shortly: the bot is still on something. */
export const looksAgain = (state: WorkState): boolean =>
  state.work !== null && workIsLive(state.work);

/** The list newest first, as the card shows it. */
export const newestFirst = (state: WorkState): BotWorkView[] => [...(state.work ?? [])].reverse();
