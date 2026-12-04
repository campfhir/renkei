/**
 * A chat's background activity, read for the indicator above its message
 * box: the background sub-agents still working (chat_subagent_runs with
 * `background`, joined to the task each was handed), the ones that failed
 * in the last day, the chat's sleep, and the pull requests it is watching
 * with the last thing that arrived for each. One read, small enough to ask
 * for every few seconds: no transcripts, no reports.
 */

import { getDataStore } from '@renkei/db';
import type {
  BackgroundAgentView,
  BackgroundWatchView,
  ChatBackgroundView,
} from './background-view';
import { openText, type ContentCipher } from './content-crypto';
import { isSleep } from './tasks/graph';
import { listTasks } from './tasks/store';
import { getTaskWait } from './tasks/wake';

/** How long a failed background sub-agent stays worth pointing at. */
export const BACKGROUND_FAILED_WINDOW_MS = 24 * 60 * 60 * 1000;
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
  if (!line) return 'Sub-agent';
  return line.length <= TITLE_MAX ? line : `${line.slice(0, TITLE_MAX - 1)}…`;
}

export async function chatBackground(
  chatId: string,
  cipher: ContentCipher,
  now: Date = new Date()
): Promise<ChatBackgroundView> {
  const [runs, wait, watches] = await Promise.all([
    getDataStore().chatThreads.listBackgroundSubagentRuns(
      chatId,
      new Date(now.getTime() - BACKGROUND_FAILED_WINDOW_MS)
    ),
    getTaskWait(chatId, cipher),
    chatWatches(chatId),
  ]);
  // The task list is only opened when a run names a task.
  const tasks = runs.some((run) => run.taskId) ? await listTasks(chatId, cipher) : [];
  const agents: BackgroundAgentView[] = runs.map((run) => {
    const task = run.taskId ? tasks.find((t) => t.id === run.taskId) : undefined;
    return {
      toolUseId: run.toolUseId,
      taskId: run.taskId,
      taskNumber: task?.number ?? null,
      title: task?.title ?? firstLineOf(run.task, cipher),
      status: run.status === 'failed' ? 'failed' : 'running',
      readOnly: run.readOnly,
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

/** The pull requests the chat is watching, by number, each with the last thing that arrived. */
async function chatWatches(chatId: string): Promise<BackgroundWatchView[]> {
  const store = getDataStore().codeProjects;
  const subscriptions = await store.listChatPrSubscriptions(chatId);
  return Promise.all(
    subscriptions.map(async (subscription) => {
      const [last] = await store.listPrEvents(subscription.id, 1);
      return {
        id: subscription.id,
        prNumber: subscription.prNumber,
        repoFullName: subscription.repoFullName,
        branch: subscription.sourceBranch,
        pipelines: subscription.watchPipelines,
        reviews: subscription.watchReviews,
        mergeWhenGreen: subscription.autoMerge,
        expiresAt: subscription.expiresAt.toISOString(),
        last: last
          ? { kind: last.kind, conclusion: last.conclusion, at: last.observedAt.toISOString() }
          : null,
      };
    })
  );
}
