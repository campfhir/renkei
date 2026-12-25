/**
 * Tool scripts that lost their process.
 *
 * A background script (execute-tools.ts) works on after the turn that
 * started it has ended, for hours if it must, so a deploy or a crash can
 * take its process. Its run row then stops being touched, and the sweep
 * that ends such runs (subagent-recovery.ts) asks here first. A script
 * keeps what starting it again needs (migration 262): its program, when
 * its time is up, and what each step it named handed back. So it is
 * started again, for the call that first started it, on the tools its
 * turn had; the steps that had finished hand back their values and the
 * rest run.
 *
 * It is not started again when that could repeat a change (a call that
 * changed something, made where no finished step covers it), when its
 * time is up, or when it has been picked up TOOL_SCRIPT_MAX_RESUMES
 * times already. Then it ends as interrupted, its task fails, and the
 * model is told what was kept and how to go on from it if it should.
 */

import { getDataStore, type ToolScriptRunRecord } from '@renkei/db';
import { resolveAgentLlm } from '@renkei/agent-llm';
import { isRecord } from '@renkei/guards';
import { TOOL_SCRIPT_MAX_RESUMES } from '@renkei/sandbox-client';
import { getOrgSettings } from '@renkei/settings';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { cipherAsOwner } from './chat-keys';
import { EXECUTE_TOOLS_TOOL } from './subagent-tools';
import { listTurnMessages } from './messages';
import { runTurnToolAgain } from './start-turn';
import { getChatRow } from './store';
import { getTurn } from './turns';

export type ScriptPickUp =
  /** Not a script's run at all: the sweep goes on as for a helper bot. */
  | { kind: 'none' }
  /** Started again; its run is running once more. */
  | { kind: 'resumed' }
  /** Left as interrupted, with what its task is told. */
  | { kind: 'left'; result: string };

/** Why a script that lost its process is not started again; null when it is. */
export function whyNotPickedUp(
  run: Pick<ToolScriptRunRecord, 'status' | 'unsafe' | 'resumes' | 'deadlineAt'>,
  now: Date
): string | null {
  if (run.status !== 'running') return 'it had already ended';
  if (run.unsafe) {
    return 'it had changed something in a step that had not finished, and starting it again could make that change twice';
  }
  if (run.resumes >= TOOL_SCRIPT_MAX_RESUMES) {
    return `it had been started again ${TOOL_SCRIPT_MAX_RESUMES} times already`;
  }
  if (run.deadlineAt.getTime() - now.getTime() < 5_000) return 'its time was up';
  return null;
}

/** What a task is told of a script that was not started again. */
export function scriptLeftResult(run: { id: string }, why: string, kept: number): string {
  return (
    `The service restarted while a script was working this task, and it was not started again: ${why}. ` +
    (kept > 0
      ? `${kept} finished step${kept === 1 ? ' is' : 's are'} kept: to go on from ${kept === 1 ? 'it' : 'them'}, create a new task and call execute_tools with resume: "${run.id}"` +
        ' — after checking what the unfinished step had already done, if it changes things.'
      : 'Nothing of it was kept; start the task again to finish it.')
  );
}

/**
 * What the model reads for a script its reply was waiting on when the
 * process went (turn-recovery.ts answers the call with it): the reply is
 * being picked up right now, so the model is the one to go on, with the
 * steps that were kept. Null when the call started no script.
 */
export async function interruptedScriptResult(
  chatId: string,
  toolUseId: string
): Promise<string | null> {
  const runs = getDataStore().toolScriptRuns;
  const run = await runs.findByCall({ chatId }, toolUseId);
  if (!run) return null;
  await runs.update(run.id, { status: 'interrupted' });
  const kept = (await runs.listCheckpoints(run.id)).length;
  if (kept === 0) return null;
  return (
    `The service restarted while this script was running. ${kept} finished step${kept === 1 ? ' is' : 's are'} kept: ` +
    `call execute_tools with resume: "${run.id}" to go on from ${kept === 1 ? 'it' : 'them'} rather than start over.` +
    (run.unsafe
      ? ' It had changed something in a step that had not finished: check what was done before running that step again.'
      : '')
  );
}

/**
 * The run a lost call belongs to, started again if it is a script that
 * can be. `start` is how: the real one below, or a test's.
 */
export async function pickUpLostScript(
  lost: { chatId: string; turnId: string; toolUseId: string },
  now: Date = new Date(),
  start: typeof startAgain = startAgain
): Promise<ScriptPickUp> {
  const runs = getDataStore().toolScriptRuns;
  const run = await runs.findByCall({ chatId: lost.chatId }, lost.toolUseId);
  if (!run) return { kind: 'none' };
  const why = whyNotPickedUp(run, now) ?? (await start(lost));
  if (why === null) return { kind: 'resumed' };
  await runs.update(run.id, { status: 'interrupted' });
  const kept = (await runs.listCheckpoints(run.id)).length;
  return { kind: 'left', result: scriptLeftResult(run, why, kept) };
}

/** Start the script again for its call; null when it was, else why not. */
async function startAgain(lost: {
  chatId: string;
  turnId: string;
  toolUseId: string;
}): Promise<string | null> {
  const chat = await getChatRow(lost.chatId);
  const turn = chat ? await getTurn(lost.chatId, lost.turnId) : null;
  if (!chat || !turn) return 'its chat is gone';
  const cipher = await cipherAsOwner('chat', chat);
  let args: Record<string, unknown> | null = null;
  for (const row of await listTurnMessages(turn.id, cipher)) {
    for (const block of row.blocks) {
      if (block.type === 'tool_use' && block.id === lost.toolUseId && isRecord(block.input)) {
        args = block.name === EXECUTE_TOOLS_TOOL ? block.input : null;
      }
    }
  }
  if (!args) return 'the call that started it could not be read';
  // One the reply waited on has no task to report to once its reply is over.
  if (args.background !== true) return 'the reply it was part of had ended';
  const llm = await resolveAgentLlm(turn.llmModelId);
  if (!llm.ok) return 'the model its chat runs on is not available';
  const settings = await getOrgSettings();
  const roles =
    turn.runner?.roles ?? (await getDataStore().sessions.latestRolesOf(chat.ownerSubject)) ?? [];
  const person = await whoIs(chat.ownerSubject);
  try {
    const started = await runTurnToolAgain(
      {
        session: { subject: chat.ownerSubject, roles },
        chat,
        cipher,
        turnId: turn.id,
        // Nothing is streamed: no reply is being written.
        assistantMessage: { id: '', seq: 0, createdAt: new Date() },
        llm: llm.val,
        thinkingBudget: turn.thinkingBudget,
        settings: settings.ok ? settings.val : null,
        timeZone: turn.runner?.timeZone ?? null,
        seenTimeZone: turn.runner?.seenTimeZone ?? null,
        origin: turn.runner?.origin ?? null,
      },
      { name: EXECUTE_TOOLS_TOOL, toolUseId: lost.toolUseId, args },
      { scriptPickedUp: true }
    );
    if (!started) return 'its chat no longer offers scripts';
    if (started.isError) return 'it could not be started';
    logger.info(
      'a background script of {actor}\'s chat "{chat}" lost its process and was started again from the steps it had finished',
      {
        component: 'chat/script-recovery',
        ...person,
        chat: chat.title || 'New chat',
        chatId: chat.id,
        turnId: turn.id,
        toolUseId: lost.toolUseId,
      }
    );
    return null;
  } catch (error) {
    logger.warn(
      'a background script of {actor}\'s chat "{chat}" lost its process and could not be started again: {error}; it is marked interrupted and its task failed',
      {
        component: 'chat/script-recovery',
        ...person,
        chat: chat.title || 'New chat',
        chatId: chat.id,
        turnId: turn.id,
        toolUseId: lost.toolUseId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return 'it could not be started';
  }
}
