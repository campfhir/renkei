/**
 * A sub-agent's run as a page follows it — in its modal, and in its card
 * in the thread while that is open — with no React: what it shows while the run is
 * read, while its call has not started yet, and once the run is there;
 * when it keeps asking again; and Stop — offered to the chat's owner
 * while the sub-agent is still working, what pressing it leaves on screen,
 * and what a refusal says; and its transcript as turns. use-subagent-run.ts
 * makes the calls. Tested in subagent-modal.model.test.ts.
 */

import type { WorkStep } from '@/lib/chat/segment';
import type { SubagentRunView } from '@/lib/chat/subagent-runs';
import type { ChatBlock } from '@/lib/chat/views';

const NOT_RECORDED = 'No such helper bot run';

export interface SubagentModalState {
  run: SubagentRunView | null;
  /** The delegating call has not started its run yet: wait, and ask again. */
  queued: boolean;
  /** The run could not be read, in words. */
  error: string | null;
  /**
   * Stop: not pressed, on its way, or asked — the sub-agent stops at its
   * next step, so the run still reads "working" for a moment after.
   */
  stop: 'idle' | 'stopping' | 'asked';
  /** A Stop the server refused, in its words; the run is still shown. */
  stopError: string | null;
}

export type SubagentModalAction =
  | { type: 'loaded'; run: SubagentRunView }
  /** The read failed; `notStarted` says the delegating call is still waiting its turn. */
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
        // A run that has ended has nothing left to stop.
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

/** Whether the modal asks again in a few seconds: a run still going, or one not started. */
export function keepsAsking(state: SubagentModalState): boolean {
  return state.error === null && (state.queued || state.run?.status === 'running');
}

/** Whether Stop is on the page at all: the owner's, while the sub-agent works. */
export function showsStop(state: SubagentModalState, isOwner: boolean): boolean {
  return isOwner && state.error === null && state.run?.status === 'running';
}

/** Whether Stop can be pressed now: shown, and not already pressed. */
export function canStop(state: SubagentModalState, isOwner: boolean): boolean {
  return showsStop(state, isOwner) && state.stop === 'idle';
}

/** What the Stop button says. */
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

// ── The transcript ──────────────────────────────────────────────────────

export interface TranscriptTurn {
  text: string;
  steps: WorkStep[];
  /** How long this model call took, when the run kept it. */
  durationMs: number | null;
}

/** The transcript as the thread renders work: per model reply, its prose and its steps. */
export function turnsOf(transcript: SubagentRunView['transcript']): TranscriptTurn[] {
  const results = new Map<string, Extract<ChatBlock, { type: 'tool_result' }>>();
  for (const message of transcript) {
    for (const block of message.blocks) {
      if (block.type === 'tool_result') results.set(block.toolUseId, block);
    }
  }
  const out: TranscriptTurn[] = [];
  for (const message of transcript) {
    if (message.role !== 'assistant') continue;
    const steps: WorkStep[] = [];
    const texts: string[] = [];
    for (const block of message.blocks) {
      switch (block.type) {
        case 'text':
          if (block.text.trim()) texts.push(block.text);
          break;
        case 'thinking':
          if (block.thinking.trim()) steps.push({ kind: 'thinking', text: block.thinking });
          break;
        case 'redacted_thinking':
          steps.push({ kind: 'redacted' });
          break;
        case 'tool_use':
          steps.push({ kind: 'call', block, result: results.get(block.id) ?? null });
          break;
        default:
          break;
      }
    }
    out.push({ text: texts.join('\n\n'), steps, durationMs: message.durationMs ?? null });
  }
  return out;
}

/**
 * What a card lists: every call, but for one that did nothing but say the
 * report, when the card shows the report itself (`reported`).
 */
export function cardTurns(
  turns: readonly TranscriptTurn[],
  reported: boolean
): readonly TranscriptTurn[] {
  return reported && turns.at(-1)?.steps.length === 0 ? turns.slice(0, -1) : turns;
}

/** How many model calls a page of a transcript shows. */
export const TURNS_A_PAGE = 5;

export interface TurnPage {
  /** Newest first, each under its own number (the run's first call is 1). */
  turns: { number: number; turn: TranscriptTurn }[];
  /** "Model calls 7–3 of 12"; null when one page holds them all. */
  range: string | null;
  /** The `top` a press on Newer or Older asks for; undefined where there is none. */
  newer: number | null | undefined;
  older: number | undefined;
}

/**
 * A page of a transcript, newest first. `top` is the number of the call at
 * its head; null is the latest page, which goes on following the run. A
 * page further back is held by its top call, so what a person is reading
 * stays put while new calls arrive.
 */
export function turnPage(turns: readonly TranscriptTurn[], top: number | null): TurnPage {
  const total = turns.length;
  const head = Math.min(top ?? total, total);
  const foot = Math.max(0, head - TURNS_A_PAGE);
  const next = head + TURNS_A_PAGE;
  return {
    turns: turns
      .slice(foot, head)
      .map((turn, index) => ({ number: foot + index + 1, turn }))
      .reverse(),
    range: total > TURNS_A_PAGE ? `Model calls ${head}–${foot + 1} of ${total}` : null,
    newer: head === total ? undefined : next >= total ? null : next,
    older: foot > 0 ? foot : undefined,
  };
}
