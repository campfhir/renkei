/**
 * A chat's background activity, read for the indicator above its message
 * box: the background sub-agents still working (chat_subagent_runs with
 * `background`, joined to the task each was handed), the ones that ended
 * in the last day (a failure is pointed at, any end is what the run's
 * card in the thread shows), the chat's sleep, and the pull requests it is
 * watching. One read, small enough to ask for every few seconds: no
 * transcripts, no reports.
 */

import { getDataStore } from '@renkei/db';
import type {
  BackgroundAgentView,
  BackgroundWatchView,
  ChatBackgroundView,
} from './background-view';
import { openText, type ContentCipher } from './content-crypto';
import { scriptStepsView } from '../script-steps.model';
import { parseScriptProgress, subagentStatusOf } from './subagent-runs';
import { isSleep } from './tasks/graph';
import { listTasks } from './tasks/store';
import { getTaskWait } from './tasks/wake';

/** How long a background sub-agent that ended is still told of. */
export const BACKGROUND_ENDED_WINDOW_MS = 24 * 60 * 60 * 1000;
const TITLE_MAX = 120;

function opened(sealed: string, cipher: ContentCipher): string {
  try {
    return openText(sealed, cipher);
  } catch {
    return '';
  }
}

function firstLineOf(sealed: string, cipher: ContentCipher): string {
  const text = opened(sealed, cipher);
  const line =
    text
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? '';
  if (!line) return 'Helper bot';
  return line.length <= TITLE_MAX ? line : `${line.slice(0, TITLE_MAX - 1)}…`;
}

/** Where a script is among its named steps, from what its run last wrote; null when it named none or it will not open. */
function scriptLineOf(
  progress: string | null,
  cipher: ContentCipher,
  status: string
): string | null {
  if (!progress) return null;
  try {
    return scriptStepsView(parseScriptProgress(cipher.open(progress)), status === 'running').line;
  } catch {
    return null;
  }
}

export async function chatBackground(
  chatId: string,
  cipher: ContentCipher,
  now: Date = new Date()
): Promise<ChatBackgroundView> {
  const [runs, wait, watches] = await Promise.all([
    getDataStore().chatThreads.listBackgroundSubagentRuns(
      chatId,
      new Date(now.getTime() - BACKGROUND_ENDED_WINDOW_MS)
    ),
    getTaskWait(chatId, cipher),
    chatWatches(chatId),
  ]);
  // The task list is only opened when a run names a task.
  const tasks = runs.some((run) => run.taskId) ? await listTasks(chatId, cipher) : [];
  // A tool script keeps a row of its own beside its run (migration 262).
  // With it, the steps the program named, for the line that says where it is.
  const scripts = new Map<string, string | null>();
  await Promise.all(
    runs.map(async (run) => {
      const kept = await getDataStore().toolScriptRuns.findByCall({ chatId }, run.toolUseId);
      if (kept) scripts.set(run.toolUseId, scriptLineOf(kept.progress, cipher, run.status));
    })
  );
  const agents: BackgroundAgentView[] = runs.map((run) => {
    const task = run.taskId ? tasks.find((t) => t.id === run.taskId) : undefined;
    return {
      toolUseId: run.toolUseId,
      taskId: run.taskId,
      taskNumber: task?.number ?? null,
      title: task?.title ?? firstLineOf(run.task, cipher),
      status: subagentStatusOf(run.status),
      readOnly: run.readOnly,
      script: scripts.has(run.toolUseId),
      scriptLine: scripts.get(run.toolUseId) ?? null,
      steps: run.steps,
      maxSteps: run.maxSteps,
      toolCalls: run.toolCalls,
      lastTool: run.lastTool,
      error: run.error,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
    };
  });
  return {
    agents,
    sleep:
      wait && isSleep(wait) ? { deadlineAt: wait.deadlineAt, reason: wait.reason ?? null } : null,
    watches,
  };
}

/** The pull requests the chat is watching, by number. */
async function chatWatches(chatId: string): Promise<BackgroundWatchView[]> {
  const subscriptions = await getDataStore().codeSpaces.listChatPrSubscriptions(chatId);
  return subscriptions.map((subscription) => ({
    id: subscription.id,
    prNumber: subscription.prNumber,
    repoFullName: subscription.repoFullName,
    branch: subscription.sourceBranch,
    pipelines: subscription.watchPipelines,
    reviews: subscription.watchReviews,
    mergeWhenGreen: subscription.autoMerge,
    mergedInto: subscription.mergeBranch,
    expiresAt: subscription.expiresAt.toISOString(),
  }));
}
