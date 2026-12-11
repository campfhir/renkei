/**
 * The chat's task tools — built in, offered in every chat and never
 * turned off: they act only on the chat's own task list (store.ts), never
 * an organization system, so they never ask for permission, are not on
 * the Preferences page's list of tools to allow or block, and work in a
 * temporary chat and under org read-only mode alike, as chat_compact does.
 *
 *   chat_task_create    plan a task (optionally under a parent, after others)
 *   chat_task_update    progress, a note, a status, wording, dependencies
 *   chat_task_complete  finish one — completed, or failed — with its result
 *   chat_task_cancel    drop one (its open subtasks with it)
 *   chat_task_list      the plan as a tree
 *   chat_task_get       one task in full, result included
 *   chat_task_delete    remove one and its subtree
 *   chat_task_wait      suspend: end this turn, wake when tasks finish —
 *                       or, with no task to watch, when the time has passed
 *   chat_sleep          the same sleep under the name a model looks for
 *
 * A sub-agent gets all but the two that suspend (`subagentTaskTools`): it
 * reports progress on the task it was given, records its steps as
 * subtasks, and its report completes the task (chat-delegate.ts).
 *
 * The runner treats them as reads (`readOnly`) only in the sense that
 * matters to it: they never ask and may run beside other calls.
 */

import {
  END_TURN_META,
  errorResult,
  textResult,
  type LocalTool,
  type LocalToolContext,
} from '../local-tools';
import {
  SLEEP_REASON_MAX,
  WAIT_EVENTS,
  findTask,
  isFinished,
  isTaskStatus,
  taskDetail,
  taskLine,
  taskRef,
  taskTree,
  tasksMarkdown,
  waitFiring,
  wakeNoteText,
  dependentsOf,
  type ChatTaskView,
  type WaitEvent,
} from './graph';
import { changeTask, createTask, deleteTask, listTasks, type TaskOutcome } from './store';
import {
  WAIT_DEFAULT_SECONDS,
  WAIT_MAX_SECONDS,
  cancelTaskWait,
  suspendOnTasks,
  wakeSoon,
} from './wake';

export const TASK_TOOL_NAMES = {
  create: 'chat_task_create',
  update: 'chat_task_update',
  complete: 'chat_task_complete',
  cancel: 'chat_task_cancel',
  list: 'chat_task_list',
  get: 'chat_task_get',
  delete: 'chat_task_delete',
  wait: 'chat_task_wait',
  sleep: 'chat_sleep',
} as const;

/** Whether a tool is one of these — the thread and the delegate tell them apart by name. */
export function isTaskTool(name: string): boolean {
  return Object.values(TASK_TOOL_NAMES).some((tool) => tool === name);
}

const TASK_REF_SCHEMA = {
  type: ['string', 'integer'],
  description: 'The task: its number (3 or "#3") or its id.',
};
const REF_LIST_SCHEMA = {
  type: 'array',
  items: { type: ['string', 'integer'] },
};

const now = () => new Date();

/** After a change: the task's line, what it unblocked, and a ping to any wait. */
function changed(outcome: TaskOutcome, context: LocalToolContext, verb: string) {
  if (!outcome.ok) return errorResult(outcome.reason);
  if (outcome.finished.length > 0) wakeSoon(context.chatId);
  const unblocked =
    outcome.task.status === 'completed'
      ? dependentsOf(outcome.task, outcome.tasks).filter(
          (dependent) =>
            !outcome.tasks.some(
              (other) => dependent.dependsOn.includes(other.id) && other.status !== 'completed'
            )
        )
      : [];
  const cascaded = outcome.finished.filter((task) => task.id !== outcome.task.id);
  return textResult(
    [
      `${verb} ${taskLine(outcome.task, outcome.tasks)}`,
      ...(cascaded.length > 0
        ? [`Also cancelled its open subtasks: ${cascaded.map(taskRef).join(', ')}.`]
        : []),
      ...(unblocked.length > 0
        ? [
            `Now ready to start: ${unblocked.map((task) => taskLine(task, outcome.tasks)).join('; ')}.`,
          ]
        : []),
    ].join('\n'),
    { taskId: outcome.task.id }
  );
}

function createTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.create,
      description:
        'Add a task to this chat’s task list — the plan you keep for work that takes several steps, so you and any helper bots know what is done, what is under way and what must wait. ' +
        'Use `parent` to make it a subtask, `depends_on` for tasks that must be completed before it can start, `subtasks` to add its steps at once. ' +
        'The person can open the list from the chat’s menu. Tasks are numbered (#1, #2…); refer to them by number.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A short imperative title: “Draft the summary”.' },
          detail: {
            type: 'string',
            description: 'What done looks like, and anything to remember.',
          },
          parent: { ...TASK_REF_SCHEMA, description: 'Make it a subtask of this task.' },
          depends_on: {
            ...REF_LIST_SCHEMA,
            description: 'Tasks (numbers or ids) that must be completed before this one starts.',
          },
          subtasks: {
            type: 'array',
            items: { type: 'string' },
            description: 'Titles of subtasks to create under it, in order.',
          },
          start: { type: 'boolean', description: 'Mark it in progress at once.' },
        },
        required: ['title'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const createdBy = context.taskActor ?? 'assistant';
      const made = await createTask(
        context.chatId,
        context.cipher,
        {
          title: input.title,
          detail: input.detail,
          parent: input.parent,
          dependsOn: input.depends_on,
          start: input.start === true,
          createdBy,
        },
        now()
      );
      if (!made.ok) return errorResult(made.reason);
      const lines = [`Created ${taskLine(made.task, made.tasks)}`];
      const titles = Array.isArray(input.subtasks)
        ? input.subtasks.filter((t): t is string => typeof t === 'string' && t.trim() !== '')
        : [];
      for (const title of titles.slice(0, 50)) {
        const sub = await createTask(
          context.chatId,
          context.cipher,
          { title, parent: made.task.id, createdBy },
          now()
        );
        if (!sub.ok) {
          lines.push(`Subtask “${title}” not created: ${sub.reason}`);
          continue;
        }
        lines.push(`  - ${taskLine(sub.task, sub.tasks)}`);
      }
      return textResult(lines.join('\n'), { taskId: made.task.id });
    },
  };
}

function updateTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.update,
      description:
        'Update a task: report progress (`progress` 0–100 and a short `note`), set its `status` — "in_progress" when you start it (refused until its dependencies are completed), "waiting" when it is held up on something outside the plan, "pending" to put it back — or change its title, detail or dependencies. ' +
        'Finish a task with chat_task_complete and drop one with chat_task_cancel.',
      inputSchema: {
        type: 'object',
        properties: {
          task: TASK_REF_SCHEMA,
          status: { type: 'string', enum: ['pending', 'in_progress', 'waiting'] },
          progress: { type: 'integer', minimum: 0, maximum: 100 },
          note: { type: 'string', description: 'Where it stands, in a sentence.' },
          title: { type: 'string' },
          detail: { type: 'string' },
          depends_on: { ...REF_LIST_SCHEMA, description: 'Replaces its dependencies.' },
        },
        required: ['task'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const status = input.status;
      if (
        status !== undefined &&
        status !== 'pending' &&
        status !== 'in_progress' &&
        status !== 'waiting'
      )
        return errorResult(
          'status here is pending, in_progress or waiting; use chat_task_complete or chat_task_cancel to finish a task.'
        );
      return changed(
        await changeTask(
          context.chatId,
          context.cipher,
          input.task,
          {
            ...(isTaskStatus(status) ? { status } : {}),
            ...(input.progress !== undefined
              ? { progress: typeof input.progress === 'number' ? input.progress : null }
              : {}),
            ...(input.note !== undefined ? { progressNote: input.note } : {}),
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.detail !== undefined ? { detail: input.detail } : {}),
            ...(input.depends_on !== undefined ? { dependsOn: input.depends_on } : {}),
          },
          now()
        ),
        context,
        'Updated'
      );
    },
  };
}

function completeTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.complete,
      description:
        'Finish a task with what it came to. `outcome` "completed" (the default) when it is done — refused while any of its subtasks is still open; "failed" when it cannot be done, saying why in `result`. ' +
        'A chat suspended on its tasks wakes when they finish.',
      inputSchema: {
        type: 'object',
        properties: {
          task: TASK_REF_SCHEMA,
          result: {
            type: 'string',
            description: 'What it came to: the answer, what changed, or why it failed.',
          },
          outcome: { type: 'string', enum: ['completed', 'failed'] },
        },
        required: ['task'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const status = input.outcome === 'failed' ? 'failed' : 'completed';
      return changed(
        await changeTask(
          context.chatId,
          context.cipher,
          input.task,
          { status, ...(input.result !== undefined ? { result: input.result } : {}) },
          now()
        ),
        context,
        status === 'failed' ? 'Failed' : 'Completed'
      );
    },
  };
}

function cancelTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.cancel,
      description:
        'Cancel a task that no longer needs doing, with its open subtasks. It stays on the list as cancelled; use chat_task_delete to remove it altogether.',
      inputSchema: {
        type: 'object',
        properties: {
          task: TASK_REF_SCHEMA,
          reason: { type: 'string', description: 'Why it was dropped.' },
        },
        required: ['task'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      return changed(
        await changeTask(
          context.chatId,
          context.cipher,
          input.task,
          { status: 'cancelled', ...(input.reason !== undefined ? { result: input.reason } : {}) },
          now()
        ),
        context,
        'Cancelled'
      );
    },
  };
}

function listTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.list,
      description:
        'This chat’s task list as a tree: each task’s number, state (to do, in progress, waiting, blocked on dependencies, completed, failed, cancelled), progress and dependencies. ' +
        '`format` "markdown" gives the checklist the person sees when they export it — use it when they ask for the tasks as Markdown.',
      inputSchema: {
        type: 'object',
        properties: {
          open_only: { type: 'boolean', description: 'Leave out finished tasks.' },
          format: { type: 'string', enum: ['tree', 'markdown'] },
        },
      },
    },
    readOnly: true,
    async execute(input, context) {
      const all = await listTasks(context.chatId, context.cipher);
      const tasks =
        input.open_only === true
          ? all.filter(
              (task) =>
                !isFinished(task.status) ||
                all.some((other) => other.parentId === task.id && !isFinished(other.status))
            )
          : all;
      if (input.format === 'markdown') return textResult(tasksMarkdown(tasks, { results: true }));
      return textResult(taskTree(tasks));
    },
  };
}

function getTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.get,
      description:
        'One task in full: its detail, dependencies, subtasks, latest progress note and result.',
      inputSchema: {
        type: 'object',
        properties: { task: TASK_REF_SCHEMA },
        required: ['task'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const tasks = await listTasks(context.chatId, context.cipher);
      const task = findTask(tasks, input.task);
      if (!task) return errorResult(`No task ${String(input.task)} in this chat.`);
      return textResult(taskDetail(task, tasks));
    },
  };
}

function deleteTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.delete,
      description:
        'Remove a task and its subtasks from the list altogether (other tasks stop depending on them). To record that something will not be done, cancel it instead.',
      inputSchema: {
        type: 'object',
        properties: { task: TASK_REF_SCHEMA },
        required: ['task'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const deleted = await deleteTask(context.chatId, context.cipher, input.task);
      if (!deleted.ok) return errorResult(deleted.reason);
      // A wait on these tasks now watches nothing: it fires as 'gone'.
      wakeSoon(context.chatId);
      return textResult(`Deleted ${deleted.deleted.map(taskRef).join(', ')}.`);
    },
  };
}

function eventsOf(value: unknown): WaitEvent[] | null {
  if (value === undefined) return [...WAIT_EVENTS];
  if (!Array.isArray(value)) return null;
  const events = WAIT_EVENTS.filter((event) => value.includes(event));
  return events.length > 0 ? events : null;
}

/** A number the model gave, or null when it gave none. */
function minutesOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Minutes as the wait's seconds: a minute at least, a day at most. */
function waitSeconds(minutes: number): number {
  return Math.round(Math.max(60, Math.min(WAIT_MAX_SECONDS, minutes * 60)));
}

function minutesText(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** What the model said it is waiting for, as one short line; null when it said nothing. */
function reasonOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  return line.length <= SLEEP_REASON_MAX ? line : `${line.slice(0, SLEEP_REASON_MAX - 1)}…`;
}

const REASON_SCHEMA = {
  type: 'string',
  maxLength: SLEEP_REASON_MAX,
  description:
    'What you are waiting for, in a few words the person reads beside the sleep ("the staging pipeline", "the deployment to finish").',
};

/** Suspend on the clock alone: a wait that watches no task, so only its deadline wakes the chat. */
async function sleep(context: LocalToolContext, minutes: number, reason: string | null) {
  const timeoutSeconds = waitSeconds(minutes);
  await suspendOnTasks({
    chatId: context.chatId,
    taskIds: [],
    events: [...WAIT_EVENTS],
    mode: 'all',
    timeoutSeconds,
    session: { subject: context.subject, roles: context.roles ?? [] },
    now: now(),
    reason: reason ? { text: reason, cipher: context.cipher } : null,
  });
  return textResult(
    `Sleeping for ${minutesText(timeoutSeconds)}. This reply ends here; you will be woken with a note when the time has passed.`,
    { [END_TURN_META]: true }
  );
}

function waitTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.wait,
      description:
        'Suspend: end this reply now and be woken when tasks finish — like registering an event listener. Use it when the remaining work is happening elsewhere (a background helper bot started with chat_delegate or code_delegate and `background`, or the person) and there is nothing useful to do until it lands. ' +
        'You are woken with a note naming each watched task and its result: by default when ALL of them have finished, or at once if one fails or is cancelled; `until` "any" wakes on the first that finishes with one of the `wake_on` outcomes. `timeout_minutes` (default 30, at most 1440) wakes you anyway. ' +
        'With no task to watch — none open, or `tasks` empty — and `timeout_minutes` given, it sleeps: the reply ends and you are woken when that time has passed, which is how to wait for something outside the task list (a build, a deployment, a job elsewhere). ' +
        'If the tasks have already finished it answers at once instead. Say briefly to the person what you are waiting for before calling it; it must be your last call in the reply. `cancel` true removes the wait without waking.',
      inputSchema: {
        type: 'object',
        properties: {
          tasks: {
            ...REF_LIST_SCHEMA,
            description: 'The tasks to watch; default every open task. Empty to sleep.',
          },
          until: { type: 'string', enum: ['all', 'any'] },
          wake_on: {
            type: 'array',
            items: { type: 'string', enum: [...WAIT_EVENTS] },
            description: 'The finishes that wake you (default all three).',
          },
          timeout_minutes: { type: 'number', minimum: 1, maximum: WAIT_MAX_SECONDS / 60 },
          reason: REASON_SCHEMA,
          cancel: { type: 'boolean' },
        },
      },
    },
    readOnly: true,
    async execute(input, context) {
      if (input.cancel === true) {
        return textResult(
          (await cancelTaskWait(context.chatId)) ? 'Wait removed.' : 'This chat was not waiting.'
        );
      }
      const tasks = await listTasks(context.chatId, context.cipher);
      let watched: ChatTaskView[];
      if (input.tasks === undefined) {
        watched = tasks.filter((task) => !isFinished(task.status));
      } else {
        const list = Array.isArray(input.tasks) ? input.tasks : [input.tasks];
        watched = [];
        for (const ref of list) {
          const task = findTask(tasks, ref);
          if (!task) return errorResult(`No task ${String(ref)} in this chat.`);
          if (!watched.includes(task)) watched.push(task);
        }
      }
      const minutes = minutesOf(input.timeout_minutes);
      if (watched.length === 0) {
        if (minutes === null)
          return errorResult(
            'No open tasks to wait on. To wait on the clock alone, give timeout_minutes.'
          );
        return sleep(context, minutes, reasonOf(input.reason));
      }
      const events = eventsOf(input.wake_on);
      if (!events) return errorResult('wake_on lists completed, failed or cancelled.');
      const mode = input.until === 'any' ? 'any' : 'all';
      const timeoutSeconds = waitSeconds(minutes ?? WAIT_DEFAULT_SECONDS / 60);
      const at = now();
      const ready = waitFiring(
        { taskIds: watched.map((task) => task.id), events, mode, deadlineAt: null },
        tasks,
        at
      );
      if (ready)
        return textResult(`${wakeNoteText(ready, tasks)}\n(Nothing to wait for — not suspended.)`);
      await suspendOnTasks({
        chatId: context.chatId,
        taskIds: watched.map((task) => task.id),
        events,
        mode,
        timeoutSeconds,
        session: { subject: context.subject, roles: context.roles ?? [] },
        now: at,
      });
      return textResult(
        `Suspended until ${mode === 'all' ? 'all of' : 'any of'} ${watched
          .map(taskRef)
          .join(
            ', '
          )} finish (${events.join(', ')}), or ${minutesText(timeoutSeconds)} pass. This reply ends here; you will be woken with a note.`,
        { [END_TURN_META]: true }
      );
    },
  };
}

/** chat_task_wait's sleep under its own name: a model that wants to sleep looks for one. */
function sleepTool(): LocalTool {
  return {
    def: {
      name: TASK_TOOL_NAMES.sleep,
      description:
        'Sleep: end this reply now and be woken when `minutes` have passed (1 to 1440); give `reason`, a few words on what you are waiting for, which the person sees beside the countdown. Use it to wait for something outside this chat — a build, a deployment, a job elsewhere — then look again; never run `sleep` in a command, which holds the reply open and can do nothing meanwhile. ' +
        'The chat is free for the person to write in while you sleep. It replaces any wait this chat already has: to be woken when tasks finish, with a time limit, use chat_task_wait instead. ' +
        'Say briefly to the person what you are waiting for before calling it; it must be your last call in the reply. chat_task_wait with `cancel` true calls a sleep off.',
      inputSchema: {
        type: 'object',
        properties: {
          minutes: { type: 'number', minimum: 1, maximum: WAIT_MAX_SECONDS / 60 },
          reason: REASON_SCHEMA,
        },
        required: ['minutes'],
      },
    },
    readOnly: true,
    async execute(input, context) {
      const minutes = minutesOf(input.minutes);
      if (minutes === null) return errorResult('Say how long to sleep: `minutes`, 1 to 1440.');
      return sleep(context, minutes, reasonOf(input.reason));
    },
  };
}

/** Every task tool, for the chat's own turn. */
export function taskTools(): LocalTool[] {
  return [
    createTool(),
    updateTool(),
    completeTool(),
    cancelTool(),
    listTool(),
    getTool(),
    deleteTool(),
    waitTool(),
    sleepTool(),
  ];
}

/** What a sub-agent gets: all but the two that suspend — a sub-agent has no turn to suspend. */
export function subagentTaskTools(): LocalTool[] {
  return taskTools().filter(
    (tool) => tool.def.name !== TASK_TOOL_NAMES.wait && tool.def.name !== TASK_TOOL_NAMES.sleep
  );
}
