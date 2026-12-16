/**
 * security: with auto mode on (`chats.auto_mode`, migration 111) nothing
 * asks. Every tool the chat may call runs without the card: a commit, a
 * push, a pull request, a Jira comment go through unasked. The person's
 * blocked tools (permission-prefs.ts) stay blocked, and org read-only
 * mode still offers no act tool at all. The person chose this for the
 * chat, and Stop is always there.
 *
 * invariant: a turn that hands work to a sub-agent (`code_delegate`) does
 * not end when the model stops talking without `task_complete` having
 * been called. The runner answers with a nudge row (kind 'nudge', role
 * user) and the loop goes again inside the same turn, so the chat's
 * one-running-turn rule, its wall clock and Stop all still hold.
 * AUTO_MAX_CONTINUES bounds a model that never says it is done.
 *
 * why: a turn that never delegated is never nudged. Answering directly,
 * or doing the work itself in the same reply, is finished the moment the
 * reply is; only a sub-agent leaves something that can be mid-flight when
 * the model stops talking (turn-runner.ts's `spawnedSubagent`).
 *
 * why: only a code space's chat honours the switch (start-turn.ts). Its
 * turns already run under working-session limits (lib/code/turn.ts), and
 * its act tools are the repository's. An ordinary chat stores the flag
 * and ignores it.
 */

import { errorResult, textResult, type LocalTool } from './local-tools';

/** invariant: read-only, so it never asks. */
export const TASK_COMPLETE_TOOL = 'task_complete';

/** invariant: how many times one turn nudges the model on before giving up on it. */
export const AUTO_MAX_CONTINUES = 20;

export type TaskOutcome = 'done' | 'needs_input';

/**
 * why: plain, and the same every time, so the model learns the loop from
 * the transcript itself.
 */
export const AUTO_NUDGE_TEXT =
  'Auto mode: a helper bot was started for this task and it has not been marked complete. Carry on with it — check what remains, do the next piece, run what proves it. ' +
  `When it is genuinely finished and verified, call ${TASK_COMPLETE_TOOL} with outcome "done" and a summary; if you truly cannot proceed without the person, call it with outcome "needs_input" and say what you need.`;

export const AUTO_BRIEF =
  'Auto mode is on: you are working unattended on the task the person gave you, and your tools run without asking for permission. Work it through to completion in this reply — decide rather than ask, act rather than propose, verify with the space’s own checks, and keep going after a setback. ' +
  `${TASK_COMPLETE_TOOL} only matters once you have delegated part of the task to a helper bot (code_delegate): once every helper bot you started has reported and its work is verified, call it with outcome "done" and a short summary of what changed and what you ran; if you truly cannot proceed without the person (a missing credential, a choice with material consequences that the task leaves open), call it with outcome "needs_input" and say exactly what you need instead. ` +
  `If a turn that started a helper bot stops without calling ${TASK_COMPLETE_TOOL}, you will simply be told to continue. A reply that answers directly, or that does the work itself without delegating, needs no ${TASK_COMPLETE_TOOL} call at all — just answer normally.`;

export interface TaskCompletion {
  outcome: TaskOutcome;
  summary: string;
}

/** invariant: null when the arguments do not name an outcome. */
export function parseTaskCompletion(input: unknown): TaskCompletion | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const record: { outcome?: unknown; summary?: unknown } = input;
  if (record.outcome !== 'done' && record.outcome !== 'needs_input') return null;
  return {
    outcome: record.outcome,
    summary: typeof record.summary === 'string' ? record.summary.trim() : '',
  };
}

export function taskCompleteTool(): LocalTool {
  return {
    def: {
      name: TASK_COMPLETE_TOOL,
      description:
        'Auto mode only, and only if you delegated part of this task to a helper bot (code_delegate): ' +
        'mark the task finished. Call it with outcome "done" once every helper bot you started has ' +
        'reported and the task is genuinely complete and verified, or "needs_input" when you cannot ' +
        'proceed without the person — then say so in your reply. A turn that started a helper bot and ' +
        'ends without calling this is answered with a request to continue; a reply that never ' +
        'delegated needs no call to this at all.',
      inputSchema: {
        type: 'object',
        properties: {
          outcome: { type: 'string', enum: ['done', 'needs_input'] },
          summary: {
            type: 'string',
            maxLength: 4_000,
            description: 'What was done and verified, or what is needed from the person.',
          },
        },
        required: ['outcome'],
      },
    },
    readOnly: true,
    async execute(input) {
      const completion = parseTaskCompletion(input);
      if (!completion) return errorResult('outcome must be "done" or "needs_input".');
      return textResult(
        completion.outcome === 'done'
          ? 'Noted: the task is marked complete. Finish your reply with what changed and what you ran.'
          : 'Noted: the task is waiting on the person. Finish your reply by saying exactly what you need from them.'
      );
    },
  };
}
