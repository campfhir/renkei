/**
 * why: in the background the delegating call answers at once while the
 * sub-agent works on, so the assistant's own calls carry on and, once it
 * suspends on `chat_task_wait` (tasks/wake.ts), the chat is idle for the
 * person to write in.
 *
 * invariant: a background sub-agent ends with the process's shutdown, or when
 * its task is finished from elsewhere. Cancelling the task in the tasks
 * dialog is how a person stops one.
 */

import type { McpToolResult } from '@renkei/mcp-client';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { onShutdown } from '@/lib/shutdown';
import { errorResult, textResult, type LocalToolContext } from './local-tools';
import { descendantsOf, findTask, isFinished, taskRef, type ChatTaskView } from './tasks/graph';
import { changeTask, listTasks } from './tasks/store';
import { wakeSoon } from './tasks/wake';

/**
 * invariant: where a sub-agent's answer turns from the run's counts to its
 * report, as subagent.ts writes it.
 */
const REPORT_MARKER = '\n\nReport:\n';

export const TASK_CANCEL_POLL_MS = 10_000;

export function taskNote(task: ChatTaskView, besides = 'Besides reading'): string {
  return `You are working task ${taskRef(task)} of the assistant's task list: “${task.title}”${
    task.detail ? ` (${task.detail})` : ''
  }. ${besides}, you may keep that list: record the steps you take as subtasks of ${taskRef(
    task
  )} (chat_task_create with parent ${task.number}), report progress on it with chat_task_update, and complete or fail your subtasks as you go. Your final report completes ${taskRef(
    task
  )} on its own; if the task cannot be done, say so plainly in the report and it is marked failed.`;
}

export function namesTask(ref: unknown): boolean {
  return ref !== undefined && ref !== null && ref !== '';
}

export async function startLinkedTask(
  context: LocalToolContext,
  ref: unknown
): Promise<{ ok: true; task: ChatTaskView } | { ok: false; error: McpToolResult }> {
  const tasks = await listTasks(context.chatId, context.cipher);
  const found = findTask(tasks, ref);
  if (!found) return { ok: false, error: errorResult(`No task ${String(ref)} in this chat.`) };
  if (isFinished(found.status)) {
    return { ok: false, error: errorResult(`${taskRef(found)} is already ${found.status}.`) };
  }
  const started = await changeTask(
    context.chatId,
    context.cipher,
    found.id,
    { status: 'in_progress' },
    new Date()
  );
  return started.ok
    ? { ok: true, task: started.task }
    : { ok: false, error: errorResult(started.reason) };
}

/**
 * invariant: a task finished meanwhile (the sub-agent's own call, the
 * person's cancel) is left as it is.
 */
export async function settleLinkedTask(
  context: LocalToolContext,
  taskId: string,
  outcome: McpToolResult
): Promise<void> {
  const tasks = await listTasks(context.chatId, context.cipher);
  const task = tasks.find((t) => t.id === taskId);
  if (task && !isFinished(task.status)) {
    const said = outcome.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n');
    // why: the task keeps the report itself, not the run's counts above it
    // (subagent.ts's report()).
    const marker = said.indexOf(REPORT_MARKER);
    const report = (marker >= 0 ? said.slice(marker + REPORT_MARKER.length) : said).trim();
    // why: subtasks the sub-agent left open would refuse the completion, so
    // they end with it.
    for (const sub of descendantsOf(taskId, tasks).filter((t) => !isFinished(t.status))) {
      await changeTask(context.chatId, context.cipher, sub.id, { status: 'cancelled' }, new Date());
    }
    const settled = await changeTask(
      context.chatId,
      context.cipher,
      taskId,
      {
        status: outcome.isError ? 'failed' : 'completed',
        result:
          report ||
          (outcome.isError ? 'The helper bot failed.' : 'The helper bot reported nothing.'),
      },
      new Date()
    );
    if (!settled.ok) {
      logger.warn(
        "a sub-agent of {actor}'s chat finished, but its task could not be marked {status} ({reason}); the task stays open",
        {
          component: 'chat/delegate',
          ...(await whoIs(context.subject)),
          chatId: context.chatId,
          taskId,
          status: outcome.isError ? 'failed' : 'completed',
          reason: settled.reason,
        }
      );
    }
  }
  wakeSoon(context.chatId);
}

/**
 * invariant: its stop is the process's shutdown or its task being finished
 * under it (cancelled by the person), never the turn's Stop. The turn's tool
 * surface is held open until it is done.
 */
export function startInBackground(
  context: LocalToolContext,
  linked: ChatTaskView,
  go: (context: LocalToolContext) => Promise<McpToolResult>,
  pollMs: number = TASK_CANCEL_POLL_MS
): McpToolResult {
  const taskId = linked.id;
  const stop = new AbortController();
  const unsubscribe = onShutdown(() => stop.abort());
  const release = context.holdTurn?.() ?? (() => {});
  const watch = setInterval(() => {
    void listTasks(context.chatId, context.cipher)
      .then((tasks) => {
        const task = tasks.find((t) => t.id === taskId);
        if (!task || isFinished(task.status)) stop.abort();
      })
      .catch(() => {});
  }, pollMs);
  watch.unref?.();
  void go({ ...context, signal: stop.signal })
    .then((outcome) => settleLinkedTask(context, taskId, outcome))
    .catch(async (error: unknown) => {
      logger.warn(
        "a background sub-agent of {actor}'s chat stopped unexpectedly; its task is marked failed: {error}",
        {
          component: 'chat/delegate',
          ...(await whoIs(context.subject)),
          chatId: context.chatId,
          taskId,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      await settleLinkedTask(context, taskId, errorResult('The helper bot stopped unexpectedly.'));
    })
    .catch(() => {})
    .finally(() => {
      clearInterval(watch);
      unsubscribe();
      release();
    });
  return textResult(
    `Started a background helper bot on ${taskRef(linked)} “${linked.title}”. It completes the task when it reports. ` +
      'Carry on with other work, or call chat_task_wait to suspend until it finishes.',
    { taskId }
  );
}
