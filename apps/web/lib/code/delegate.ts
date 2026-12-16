/**
 * why: a sub-agent commits and pushes its own work as it goes. A run can last
 * hours, the checkout dies with the sandbox, and work that waited for the
 * orchestrator to push it was lost whenever a restart came first.
 *
 * why: a sub-agent that changes things works in a git worktree of its own, on
 * a branch started at the chat's branch's last commit (`SubagentCheckout`,
 * made by lib/code/tools.ts), so several run at once without touching each
 * other's files or the chat's. A read-only one reads the chat's own checkout.
 *
 * invariant: the orchestrating chat stays in charge. It decides what to
 * delegate, reads the report, merges each branch and opens the pull request;
 * a sub-agent cannot delegate further. With `background` the call answers at
 * once (lib/chat/subagent-tasks.ts), and once the orchestrator suspends on
 * chat_task_wait the chat is idle, so the person can write while the
 * sub-agents work.
 *
 * invariant: the loop, the model roster and the record kept of the run are
 * lib/chat/subagent.ts's, shared with `chat_delegate`
 * (lib/chat/chat-delegate.ts). This tool's own part is which tools the
 * sub-agent gets and what it is told.
 */

import type { LlmToolDef } from '@renkei/agent-llm';
import type { McpToolResult } from '@renkei/mcp-client';
import {
  createLocalToolSet,
  errorResult,
  type LocalTool,
  type LocalToolContext,
} from '@/lib/chat/local-tools';
import {
  SUBAGENT_INSTRUCTIONS_MAX_CHARS,
  SUBAGENT_TASK_MAX_CHARS,
  modelArgumentSchema,
  modelChoiceDescription,
  pickSubagentLlm,
  runSubagent,
  stepsOf,
  str,
  type ResolveSubagentLlm,
  type SubagentModelChoice,
} from '@/lib/chat/subagent';
import { CODE_DELEGATE_TOOL } from '@/lib/chat/subagent-tools';
import {
  namesTask,
  settleLinkedTask,
  startInBackground,
  startLinkedTask,
  taskNote,
} from '@/lib/chat/subagent-tasks';
import type { ChatTaskView } from '@/lib/chat/tasks/graph';
import { subagentTaskTools } from '@/lib/chat/tasks/tools';

export { matchSubagentModel, subagentModelOf, type SubagentModelChoice } from '@/lib/chat/subagent';
/** why: start-turn.ts gates auto mode's task_complete nudge on this name. */
export { CODE_DELEGATE_TOOL } from '@/lib/chat/subagent-tools';

export const DELEGATE_DEFAULT_STEPS = 40;
export const DELEGATE_MAX_STEPS = 200;
export const DELEGATE_WALL_CLOCK_MS = 45 * 60_000;
/**
 * why: well past the sub-agent's own wall clock, so the turn's generic
 * per-tool race (`toolTimeoutMs`, a couple of minutes) never fires on one
 * still working. A race that fired here would not stop the sub-agent, which
 * has no cancellation of its own. It would only tell the orchestrator,
 * wrongly, that it failed while it kept running unseen, and the thread would
 * show a real report as permanently failed.
 */
export const DELEGATE_TOOL_TIMEOUT_MS = DELEGATE_WALL_CLOCK_MS + 15 * 60_000;

/**
 * why: in auto mode (auto-mode.ts) the person has left the chat to work a
 * task through unattended, so one sub-agent may spend hours on a stage of it:
 * four hours of wall clock, and enough model calls to use them.
 *
 * invariant: the orchestrating turn's own wall clock (CODE_TURN_LIMITS, six
 * hours) still bounds the whole task across its stages, and Stop ends a
 * sub-agent at any point.
 */
export const DELEGATE_AUTO_DEFAULT_STEPS = 400;
export const DELEGATE_AUTO_MAX_STEPS = 1_000;
export const DELEGATE_AUTO_WALL_CLOCK_MS = 4 * 60 * 60_000;
export const DELEGATE_AUTO_TOOL_TIMEOUT_MS = DELEGATE_AUTO_WALL_CLOCK_MS + 15 * 60_000;

/**
 * invariant: a sub-agent never gets further delegation, nor what outlives or
 * undoes its task. Committing and pushing are not here: see
 * `subagentPushTool` for the one thing its push refuses.
 */
export const WITHHELD_FROM_SUBAGENTS: ReadonlySet<string> = new Set([
  CODE_DELEGATE_TOOL,
  'code_clone',
  // why: a service or a preview outlives the sub-agent's task; what runs
  // beside the checkout is the orchestrator's call.
  'code_service_start',
  'code_service_stop',
  'code_preview_start',
  'code_preview_stop',
  // why: changing the host's pipeline variables reaches past the checkout;
  // the orchestrator makes that call with the person. A sub-agent may read
  // them.
  'code_pipeline_set_variables',
  // why: watching a pull request wakes the orchestrator's chat, and merging
  // one is the person's ask made to the orchestrator. A sub-agent may read
  // one. The branch's saved pipeline and the organization's catalogue are
  // shared with the person's builder page: the orchestrator writes them.
  'code_pipeline_propose',
  'code_pipeline_write',
  'code_ci_block_draft',
  // why: deleting a branch on the remote (and the chat's worktree with its
  // own) is the orchestrator's last step, once everything is merged.
  'code_git_cleanup_branch',
  // why: the secrets card is put in front of the person, so it is the
  // orchestrator's.
  'code_pipeline_request_secrets',
  'code_pr_subscribe',
  'code_pr_unsubscribe',
  'code_pr_merge',
  // why: reading a Salesforce org is on the person's own connection and lands
  // a whole tree of files: the orchestrator's call, made where the person
  // sees it.
  'code_salesforce_pull',
  // why: setting up the pipeline saves the space's environments and opens
  // pull requests: the orchestrator's, like the pipeline's variables.
  'code_salesforce_setup_pipeline',
  // why: a hard reset or a clean undoes what the orchestrator and the person
  // may be counting on. The rest of git (fetch, branches, log, stash, rebase,
  // merge, a sparse checkout) is a sub-agent's to use for its task, as a
  // developer's would be.
  'code_git_reset',
  'code_git_clean',
]);

const SUB_AGENT_BRIEF = `You are a helper bot working in a repository's checkout on behalf of an orchestrating assistant, which gave you one task and will read your report. Use the code_* tools to do the task yourself: look before you change anything, make the change, run what proves it (the space's tests, lint or build) and read the output; git is yours too — fetch, branches, stash, rebase or merge when the task calls for it (a rebase or merge that stops on conflicts names the files: fix them and continue, or abort). Save your work as you go: the checkout lives on a sandbox that can restart mid-task, and whatever was never pushed is lost with it. So when you change files, commit each piece that stands (code_git_commit, with a message that says what changed and why) and push it straight away (code_git_push) — every few edits on a long task, work in progress included, and always before your report — on the branch the checkout is already on unless the task names another. Never replace a remote branch (no forced push); if a push is refused, say so in your report and carry on. Do not open pull requests, do not ask questions — decide, act, and report. Your final message is your report: what you did, which files you changed, what you ran and what it said, what you committed and whether it is pushed, and anything you could not do or are unsure of. Be concrete and brief.`;

function ownWorktreeNote(checkout: { branch: string; from: string }): string {
  return `You work in a git worktree of your own, on the branch ${checkout.branch}, started at the last commit of the orchestrator's branch ${checkout.from}. Nothing here is shared: no other helper bot's edits appear in it, yours appear nowhere else, and what the orchestrator had not committed is not in it. Stay on this branch — commit on it and push it; the orchestrator merges it into its own once it has your report, so anything you leave uncommitted is not part of your work. Name the branch in your report.`;
}

const SHARED_CHECKOUT_NOTE = `You work in the orchestrator's own checkout, and other helper bots may be working in it at the same time on other files: touch only what your task covers, commit only the paths you changed (code_git_commit with paths, never everything), do not switch branches, stash, rebase or merge unless the task says to, and if git reports that another process holds the lock or the push is behind the remote, try again at your next step (code_git_pull first for a push that is behind).`;

export interface SubagentCheckout {
  tools: LocalTool[];

  branch: string;
  /** invariant: the chat's branch it started from. */
  from: string;
  /**
   * invariant: what was left uncommitted is kept as a commit on the branch,
   * and the branch outlives the worktree. The answer is what the orchestrator
   * needs to know to bring the work in.
   */
  close(context: LocalToolContext): Promise<string>;
}

/**
 * invariant: a string answer says why there is no worktree; the sub-agent
 * then works in the chat's checkout.
 */
export type OpenSubagentCheckout = (
  context: LocalToolContext,
  key: string
) => Promise<{ ok: true; checkout: SubagentCheckout } | { ok: false; reason: string }>;

/**
 * invariant: the suffix comes from the delegation's own id, so the same
 * delegation always names the same branch and two never share one.
 *
 * vendor: the branch sits beside the chat's branch, never under it, because
 * git cannot hold both `a` and `a/b`.
 */
export function subagentBranchName(from: string, key: string): string {
  const suffix = key
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toLowerCase();
  return `${from.slice(0, 180)}-sub-${suffix || 'agent'}`;
}

const PUSH_TOOL = 'code_git_push';

/**
 * why: a forced push rewrites what the orchestrator and other chats may have
 * fetched, and nobody is asked before a sub-agent's call, so replacing a
 * remote branch stays with the orchestrator.
 */
export function subagentPushTool(push: LocalTool): LocalTool {
  return {
    ...push,
    async execute(input, context) {
      if (input.forceWithLease === true) {
        return errorResult(
          'A helper bot does not replace a remote branch. Push without forceWithLease, or say in ' +
            'your report that the branch needs a forced push and leave it to the orchestrator.'
        );
      }
      return push.execute(input, context);
    },
  };
}

function withNote(result: McpToolResult, note: string): McpToolResult {
  return note ? { ...result, content: [...result.content, { type: 'text', text: note }] } : result;
}

export interface DelegateOptions {
  /**
   * invariant: absent or empty, every sub-agent runs on the turn's own model
   * and the `model` argument is not offered.
   */
  models?: SubagentModelChoice[];

  resolve?: ResolveSubagentLlm;

  auto?: boolean;
  /** invariant: absent, every sub-agent works in the chat's checkout. */
  checkout?: OpenSubagentCheckout;
}

/**
 * invariant: `tools` is the full code_* set for the space. The sub-agent gets
 * it minus what is withheld, and only the read-only part when the task says
 * so.
 */
export function codeDelegateTool(tools: LocalTool[], options: DelegateOptions = {}): LocalTool {
  const forSubagent = (all: LocalTool[]) =>
    all
      .filter((tool) => !WITHHELD_FROM_SUBAGENTS.has(tool.def.name))
      .map((tool) => (tool.def.name === PUSH_TOOL ? subagentPushTool(tool) : tool));
  const offered = forSubagent(tools);
  const models = options.models ?? [];
  const auto = options.auto === true;
  const defaultSteps = auto ? DELEGATE_AUTO_DEFAULT_STEPS : DELEGATE_DEFAULT_STEPS;
  const maxSteps = auto ? DELEGATE_AUTO_MAX_STEPS : DELEGATE_MAX_STEPS;
  const wallClockMs = auto ? DELEGATE_AUTO_WALL_CLOCK_MS : DELEGATE_WALL_CLOCK_MS;
  const def: LlmToolDef = {
    name: CODE_DELEGATE_TOOL,
    description:
      'Hand one bounded task to a helper bot: a fresh model loop with its own instructions and the ' +
      'same repository tools (reading, searching, editing, running commands, committing and ' +
      'pushing as it goes, so its work survives an interruption — never a forced push), which ' +
      'works until done and answers with a report. Several calls in the same reply run side by ' +
      'side (up to four at once). A helper bot that changes things works in a git worktree of its ' +
      'own, on a branch started at your branch’s last commit: commit what it needs before you ' +
      'delegate (your uncommitted files are not in its worktree), and when its report is in, ' +
      'merge its branch into yours with code_git_merge — its answer names the branch. A ' +
      'readOnly one reads this checkout as it is. This is the usual way to do ' +
      'anything that takes more than a handful of tool calls — an investigation, finding every ' +
      'place a change touches, one self-contained piece of a change, a test suite run and fixed — ' +
      'because its calls and results stay in its own conversation and only the report enters ' +
      'this one (readOnly for a pure investigation). Give it a complete, self-contained task and ' +
      'say what to report — it sees nothing of this chat ' +
      '— and read its report critically; you remain responsible for the result, for checking ' +
      'what it claims, and for seeing that everything it changed is committed and pushed. ' +
      `A helper bot makes at most maxSteps model calls (default ${defaultSteps}). ` +
      'A person can open its full transcript from this chat, so the report can stay brief.' +
      modelChoiceDescription(models),
    inputSchema: {
      type: 'object',
      properties: {
        task: {
          type: 'string',
          minLength: 1,
          maxLength: SUBAGENT_TASK_MAX_CHARS,
          description:
            'What to do, in full: the goal, the files or area, how to verify, what to report.',
        },
        instructions: {
          type: 'string',
          maxLength: SUBAGENT_INSTRUCTIONS_MAX_CHARS,
          description:
            'Standing instructions for this helper bot — the role it plays, conventions to keep, what not to touch.',
        },
        readOnly: {
          type: 'boolean',
          description:
            'Only reading and searching tools: for an investigation that must change nothing.',
        },
        inPlace: {
          type: 'boolean',
          description:
            'Work in this chat’s own checkout instead of a worktree of its own — only for a task that ' +
            'needs your uncommitted files as they are. Never for helper bots running at once.',
        },
        task_id: {
          type: ['string', 'integer'],
          description:
            'A task of this chat’s task list (its number or id) that this helper bot works: it goes in progress, the helper bot can add subtasks and progress to it, and the report completes it (or fails it).',
        },
        background: {
          type: 'boolean',
          description:
            'Needs task_id. Return at once and let the helper bot work while you carry on with your own calls; its task completes when it reports, with the branch to merge in its result. Wait for it with chat_task_wait — the chat is then free for the person to write in. Cancelling the task stops it.',
        },
        maxSteps: {
          type: 'integer',
          minimum: 1,
          maximum: maxSteps,
          description: `Model calls the helper bot may make (default ${defaultSteps}).`,
        },
        ...modelArgumentSchema(models),
      },
      required: ['task'],
    },
  };

  return {
    def,
    // why: several delegations in one reply are independent pieces of work,
    // and each can take an hour, so they run side by side, not in a queue.
    concurrent: true,
    timeoutMs: auto ? DELEGATE_AUTO_TOOL_TIMEOUT_MS : DELEGATE_TOOL_TIMEOUT_MS,
    async execute(input, context: LocalToolContext) {
      if (!context.llm) return errorResult('Helper bots are not available in this chat.');
      const task = str(input.task).trim();
      if (!task) return errorResult('Say what the helper bot should do.');
      const picked = await pickSubagentLlm(
        context,
        str(input.model).trim(),
        models,
        options.resolve
      );
      if (!picked.ok) return picked.error;
      const instructions = str(input.instructions).trim();
      const readOnly = input.readOnly === true || context.readOnly;
      const background = input.background === true;
      if (background && !namesTask(input.task_id)) {
        return errorResult(
          'A background helper bot needs a task to report to: create one with chat_task_create and pass its number as task_id.'
        );
      }
      if (background && !readOnly && input.inPlace === true) {
        return errorResult(
          'A background helper bot that changes things works in a worktree of its own, not in this checkout, which you go on using: drop inPlace, or drop background.'
        );
      }
      // why: where a worktree cannot be made (the chat is not on a branch,
      // the worker's limit) the sub-agent works in the chat's checkout, as
      // one asked to does. Not in the background, though, where the chat goes
      // on using it.
      let checkout: SubagentCheckout | null = null;
      let unavailable = '';
      if (!readOnly && input.inPlace !== true && options.checkout) {
        const opened = await options.checkout(context, context.toolUseId ?? '');
        if (opened.ok) checkout = opened.checkout;
        else if (background) {
          return errorResult(
            `A worktree could not be made for this helper bot — ${opened.reason} Run it without background, or fix that first.`
          );
        } else unavailable = opened.reason;
      }

      let linked: ChatTaskView | null = null;
      if (namesTask(input.task_id)) {
        const started = await startLinkedTask(context, input.task_id);
        if (!started.ok) {
          await checkout?.close(context).catch(() => {});
          return started.error;
        }
        linked = started.task;
      }
      const set = createLocalToolSet([
        ...(readOnly
          ? offered.filter((tool) => tool.readOnly === true)
          : checkout
            ? forSubagent(checkout.tools)
            : offered),
        ...(linked ? subagentTaskTools() : []),
      ]);
      const brief =
        (readOnly
          ? SUB_AGENT_BRIEF
          : `${SUB_AGENT_BRIEF}\n\n${checkout ? ownWorktreeNote(checkout) : SHARED_CHECKOUT_NOTE}`) +
        (linked ? `\n\n${taskNote(linked, 'Besides the repository')}` : '');
      const worktree = checkout;
      const go = async (runContext: LocalToolContext): Promise<McpToolResult> => {
        const run = runSubagent({
          llm: picked.llm,
          system: instructions
            ? `${brief}\n\nInstructions from the orchestrator:\n${instructions}`
            : brief,
          task,
          instructions: instructions || null,
          readOnly,
          maxSteps: stepsOf(input.maxSteps, defaultSteps, maxSteps),
          wallClockMs,
          taskId: linked?.id ?? null,
          background,
          tools: {
            defs: () => set.defs(),
            run: (name, args, toolUseId) =>
              set.run(name, args, {
                ...runContext,
                toolUseId,
                // invariant: a sub-agent's own tools record nothing further:
                // one run, one record.
                subagents: undefined,
                taskActor: 'subagent',
              }),
          },
          context: runContext,
        });
        if (!worktree) {
          const result = await run;
          return unavailable
            ? withNote(
                result,
                `[This helper bot worked in this chat’s own checkout: a worktree of its own could not be made — ${unavailable}]`
              )
            : result;
        }
        // invariant: whatever the run came to, the worktree is put away and
        // the branch named.
        const result = await run.catch(async (error: unknown) => {
          await worktree.close(context).catch(() => {});
          throw error;
        });
        return withNote(result, await worktree.close(context));
      };
      if (!linked) return go(context);
      if (!background) {
        const outcome = await go(context);
        await settleLinkedTask(context, linked.id, outcome);
        return outcome;
      }

      return startInBackground(context, linked, go);
    },
  };
}
