/**
 * invariant: a suspended chat holds one wait (`chat_task_waits`) and is idle,
 * no turn running and nothing spent, like an event listener registered and
 * left. A sleep (`chat_sleep`, or chat_task_wait with no task to watch) is
 * the same wait naming no task: nothing but its deadline wakes it.
 *
 * invariant: whatever finishes a task (a background sub-agent reporting, the
 * person completing or cancelling one in the tasks dialog, another tool call)
 * calls `wakeIfReady`. The deadline is kept by a timer in this process plus
 * the turn-recovery sweep on every web process (turn-recovery.ts), so a
 * restart loses no timeout.
 *
 * invariant: firing claims the wait (the store's clearWait: of two that race,
 * one wins) and opens a turn the way a preview card's decision does
 * (widget-tools.ts): a note row, which the person sees as a line in the
 * thread, that is also the user row of a new turn, run as the chat's owner
 * with the roles they had when the chat suspended. A chat whose turn is still
 * running when its wait fires keeps the wait; that turn's end looks again
 * (start-turn.ts).
 */

import { getDataStore, type ChatTaskWaitRecord } from '@renkei/db';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { chatCipherById } from '../chat-keys';
import { openText, sealText, type ContentCipher } from '../content-crypto';
import {
  isSleep,
  sleepWokenNoteText,
  waitFiring,
  wakeNoteText,
  type TaskWaitView,
  type WaitEvent,
} from './graph';
import { listTasks } from './store';

export const WAIT_MAX_SECONDS = 24 * 60 * 60;

export const WAIT_DEFAULT_SECONDS = 30 * 60;
const DUE_BATCH = 50;

/** invariant: null when there is no reason, no key to open it with, or it will not open. */
function reasonOf(wait: ChatTaskWaitRecord, cipher: ContentCipher | null): string | null {
  if (!wait.reason || !cipher) return null;
  try {
    return openText(wait.reason, cipher);
  } catch {
    return null;
  }
}

/** security: the reason is given only to a caller holding the chat's key. */
export function waitViewOf(
  wait: ChatTaskWaitRecord,
  cipher: ContentCipher | null = null
): TaskWaitView {
  return {
    taskIds: wait.taskIds,
    events: wait.events,
    mode: wait.mode,
    deadlineAt: wait.deadlineAt?.toISOString() ?? null,
    reason: reasonOf(wait, cipher),
  };
}

export async function getTaskWait(
  chatId: string,
  cipher: ContentCipher | null = null
): Promise<TaskWaitView | null> {
  const wait = await getDataStore().chatTasks.getWait(chatId);
  return wait ? waitViewOf(wait, cipher) : null;
}

export type OpenWakeTurn = (input: {
  session: { subject: string; roles: string[] };
  chatId: string;
  text: string;
}) => Promise<{ ok: true } | { ok: false; running: boolean }>;

/**
 * invariant: the text is a line in the thread and the user row of a new turn,
 * opened as the person. A task wait firing uses it, and a code chat's
 * checkout becoming ready (lib/code/checkout.ts).
 */
export const openNoteTurn: OpenWakeTurn = async (input) => {
  // why: imported when first needed, because start-turn imports the chat's
  // tools, and they import this.
  const { startChatTurn } = await import('../start-turn');
  const started = await startChatTurn({
    ...input,
    kind: 'note',
    // why: a wake fires from background work (a sub-agent's report, a timer,
    // the sweep) as often as from a request, so the turn runs on its own
    // rather than through Next's after(), which needs a request around it. A
    // resumed turn runs the same way (turn-recovery.ts).
    defer: (task) => {
      void task().catch(async (error: unknown) =>
        logger.error(
          "the turn that woke {actor}'s chat crashed; the chat shows no answer to the wake: {error}",
          {
            component: 'chat/tasks',
            ...(await whoIs(input.session.subject)),
            chatId: input.chatId,
            error: error instanceof Error ? error.message : String(error),
          }
        )
      );
    },
  });
  if (started.ok) return { ok: true };
  return { ok: false, running: started.err.type === 'ALREADY_RUNNING' };
};

declare global {
  var __renkeiTaskWaitTimers: Map<string, ReturnType<typeof setTimeout>> | undefined;
}

function timers(): Map<string, ReturnType<typeof setTimeout>> {
  globalThis.__renkeiTaskWaitTimers ??= new Map();
  return globalThis.__renkeiTaskWaitTimers;
}

function clearTimer(chatId: string): void {
  const timer = timers().get(chatId);
  if (timer) clearTimeout(timer);
  timers().delete(chatId);
}

/** why: the timer looks again in this process only; the sweep covers a restart. */
function scheduleTimer(chatId: string, subject: string, deadlineAt: Date | null, now: Date): void {
  clearTimer(chatId);
  if (!deadlineAt) return;
  const delay = Math.max(0, deadlineAt.getTime() - now.getTime()) + 250;
  const timer = setTimeout(() => {
    timers().delete(chatId);
    void wakeIfReady(chatId).catch(async (error: unknown) =>
      logger.warn(
        "the task-wait deadline of {actor}'s chat came, but the chat could not be checked; the sweep will look again: {error}",
        {
          component: 'chat/tasks',
          ...(await whoIs(subject)),
          chatId,
          error: error instanceof Error ? error.message : String(error),
        }
      )
    );
  }, delay);
  timer.unref?.();
  timers().set(chatId, timer);
}

/** invariant: replaces any wait the chat had. On no tasks it is a sleep until the timeout. */
export async function suspendOnTasks(input: {
  chatId: string;
  taskIds: string[];
  events: WaitEvent[];
  mode: 'any' | 'all';
  timeoutSeconds: number;
  session: { subject: string; roles: string[] };
  now: Date;
  /** invariant: kept sealed under the chat's key; left out when it cannot be sealed. */
  reason?: { text: string; cipher: ContentCipher } | null;
}): Promise<TaskWaitView> {
  const deadlineAt = new Date(input.now.getTime() + input.timeoutSeconds * 1000);
  const sealed = input.reason ? sealText(input.reason.text, input.reason.cipher) : null;
  const wait = await getDataStore().chatTasks.putWait({
    chatId: input.chatId,
    taskIds: input.taskIds,
    events: input.events,
    mode: input.mode,
    deadlineAt,
    reason: sealed?.ok ? sealed.val : null,
    subject: input.session.subject,
    roles: input.session.roles,
  });
  scheduleTimer(input.chatId, input.session.subject, deadlineAt, input.now);
  return waitViewOf(wait, input.reason?.cipher ?? null);
}

export async function cancelTaskWait(chatId: string): Promise<boolean> {
  clearTimer(chatId);
  return getDataStore().chatTasks.clearWait(chatId);
}

/**
 * invariant: true when a woken turn was opened. A wait whose chat is mid-turn
 * stays for that turn's end to look again; one whose turn cannot open for any
 * other reason (no model) is spent, its note left out. The person sees the
 * tasks in the dialog either way.
 */
export async function wakeIfReady(
  chatId: string,
  options: { now?: Date; open?: OpenWakeTurn } = {}
): Promise<boolean> {
  const store = getDataStore().chatTasks;
  const wait = await store.getWait(chatId);
  if (!wait) return false;
  const now = options.now ?? new Date();
  const cipher = await chatCipherById(chatId);
  const tasks = await listTasks(chatId, cipher);
  const firing = waitFiring(waitViewOf(wait), tasks, now);
  if (!firing) {
    if (!timers().has(chatId)) scheduleTimer(chatId, wait.subject, wait.deadlineAt, now);
    return false;
  }
  if (!(await store.clearWait(chatId))) return false;
  clearTimer(chatId);
  const open = options.open ?? openNoteTurn;
  const opened = await open({
    session: { subject: wait.subject, roles: wait.roles },
    chatId,
    text: wakeNoteText(firing, tasks),
  });
  if (opened.ok) {
    logger.info("{actor}'s chat woke from its wait ({reason}); a note turn was opened", {
      component: 'chat/tasks',
      ...(await whoIs(wait.subject)),
      chatId,
      reason: firing.reason,
    });
    return true;
  }
  if (opened.running) {
    // why: put back as it was; the running turn's end looks again.
    await store.putWait({
      chatId,
      taskIds: wait.taskIds,
      events: wait.events,
      mode: wait.mode,
      deadlineAt: wait.deadlineAt,
      reason: wait.reason,
      subject: wait.subject,
      roles: wait.roles,
    });
    return false;
  }
  logger.warn(
    "{actor}'s chat could not be woken from its wait ({reason}); the wait was dropped and the chat will not be told",
    {
      component: 'chat/tasks',
      ...(await whoIs(wait.subject)),
      chatId,
      reason: firing.reason,
    }
  );
  return false;
}

/**
 * invariant: only a sleep is ended early by the person; a wait on tasks ends
 * when they do, or by finishing them in the tasks dialog. The chat is woken
 * as it would have been at its time, with a note saying who woke it.
 * 'running' means a turn is under way, so the sleep stays as it was.
 */
export async function wakeSleepNow(
  chatId: string,
  by: string,
  options: { open?: OpenWakeTurn } = {}
): Promise<'woken' | 'not-asleep' | 'running' | 'failed'> {
  const store = getDataStore().chatTasks;
  const wait = await store.getWait(chatId);
  if (!wait || !isSleep(waitViewOf(wait))) return 'not-asleep';
  if (!(await store.clearWait(chatId))) return 'not-asleep';
  clearTimer(chatId);
  const opened = await (options.open ?? openNoteTurn)({
    session: { subject: wait.subject, roles: wait.roles },
    chatId,
    text: sleepWokenNoteText(by),
  });
  if (opened.ok) return 'woken';
  // why: not woken after all, so the sleep goes back as it was, to end at its
  // own time.
  await store.putWait({
    chatId,
    taskIds: wait.taskIds,
    events: wait.events,
    mode: wait.mode,
    deadlineAt: wait.deadlineAt,
    reason: wait.reason,
    subject: wait.subject,
    roles: wait.roles,
  });
  scheduleTimer(chatId, wait.subject, wait.deadlineAt, new Date());
  return opened.running ? 'running' : 'failed';
}

/** why: for callers that must not fail on a wake, this logs rather than throws. */
export function wakeSoon(chatId: string): void {
  void wakeIfReady(chatId).catch((error: unknown) =>
    logger.warn(
      "a chat's task wait could not be checked after a task changed; the sweep will look again: {error}",
      {
        component: 'chat/tasks',
        chatId,
        error: error instanceof Error ? error.message : String(error),
      }
    )
  );
}

export async function fireDueTaskWaits(now = new Date()): Promise<number> {
  const due = await getDataStore().chatTasks.listDueWaits(now, DUE_BATCH);
  let woke = 0;
  for (const wait of due) {
    if (await wakeIfReady(wait.chatId, { now })) woke += 1;
  }
  return woke;
}
