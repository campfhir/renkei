/**
 * What a chat turn inside a code project gets: the code_* tools bound to
 * the project's checkout, and what the system prompt says about the
 * repository. Asked once per turn, because the checkout's state lives on
 * the sandbox worker — and because the checkout is made here: nothing is
 * cloned when a project is created; the first turn that needs it clones
 * the repository with the chatting person's own grant on the project's
 * git host and hands the turn a step that waits for it — shown in the chat like a
 * tool call, "Cloning the repository", right after the prompt — so the
 * tools are usable by the time the model speaks. A checkout the worker's
 * sweep retired, or whose clone failed, is cloned again the same way.
 *
 * The tools never work in that clone itself: it is the project's base,
 * left alone. Each chat works in a git worktree of it, made here on the
 * chat's first turn (`startChatWorktree`, lib/code/projects.ts) and
 * recorded on the chat, so chats in one project run at the same time
 * without seeing each other's files or branch switches. A new project's
 * first turn waits for the clone, then makes the worktree, in the same
 * step.
 *
 * A checkout can also go mid-turn — the worker's volume replaced, its row
 * retired, another chat's clone replacing it. The tools are handed a way
 * back (`recover`, lib/code/tools.ts): re-read the project, adopt a newer
 * clone if one is there, otherwise clone again with the same grant, make
 * the chat's worktree in it, wait as the first step would, and let the
 * call that hit the wall run again.
 */

import { getPublicBaseUrl } from '@renkei/settings';
import {
  sandboxServicesEnabled,
  sandboxWorkspacesEnabled,
  sbEnvList,
} from '@renkei/sandbox-client';
import { errorResult, textResult, type LocalTool } from '@/lib/chat/local-tools';
import { listChatModels } from '@/lib/chat/models';
import { SANDBOX_STARTING_ADVICE } from '@/lib/chat/request-builder';
import { getProjectRow, type ProjectRow } from '@/lib/chat/projects';
import { getChatRow } from '@/lib/chat/store';
import type { PreludeStep, TurnLimits } from '@/lib/chat/turn-runner';
import { ensureChatWorktree } from './worktree';
import { codeProjectTarget } from './scope';
import { codeTools, type CheckoutRecovery } from './tools';
import type { ResourceRole } from '@/lib/chat/access';
import { getCodeWatchPrefs } from '@renkei/user-prefs';
import { codePreviewHost } from './preview-host-server';
import { hasSalesforceAdminConnection } from './salesforce-pull';
import {
  CLONE_WAIT_MS,
  awaitClone,
  baseLost,
  registerCheckoutWake,
  resolveBase,
  worktreeOfBase,
  type Actor,
  type Chat,
  type Target,
} from './checkout';

/** The name the clone step carries in the transcript, beside the code_* tools. */
export const CLONE_STEP_NAME = 'code_clone';
/**
 * How long the turn's own step waits on a clone before handing the wait
 * to the background (checkout.ts): long enough for a clone that is nearly
 * done, short enough that the person is not left watching a step.
 */
export const CLONE_QUICK_WAIT_MS = 12_000;
export { CLONE_WAIT_MS } from './checkout';

function bytes(value: number): string {
  if (value < 1_048_576) return `${Math.max(1, Math.round(value / 1024))} KB`;
  if (value < 1_073_741_824) return `${(value / 1_048_576).toFixed(1)} MB`;
  return `${(value / 1_073_741_824).toFixed(2)} GB`;
}

/**
 * Bring a chat's checkout back for the tools mid-turn. The project row
 * and the chat are read again first: another chat may already have cloned
 * the project anew (its id is adopted, its clone waited on) — only a
 * base that is truly gone or failed is cloned again, with the chatting
 * person's grant — and the chat's worktree is then made in it.
 */
async function recoverCheckout(
  project: ProjectRow,
  chat: Chat,
  actor: Actor,
  target: Target,
  lostId: string
): Promise<CheckoutRecovery> {
  if (!project.repo) return { ok: false, message: 'the project names no repository.' };
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 1000);
  const fresh = (await getProjectRow(project.id)) ?? project;
  const freshChat = (await getChatRow(chat.id)) ?? chat;
  // The lost id is the chat's worktree or the base under it; the base is
  // only cloned again when the worker no longer has it.
  const base = await resolveBase(fresh, actor, target, { notId: lostId });
  if (!base.ok) return { ok: false, message: base.message };
  const settled = await awaitClone(target, base.val, started + CLONE_WAIT_MS);
  if (!settled) return { ok: false, message: 'the checkout disappeared while cloning.' };
  if (settled.status === 'failed') {
    return { ok: false, message: settled.error ?? 'the clone failed.' };
  }
  if (settled.status !== 'ready') {
    return { ok: false, message: `the clone is still running after ${seconds()}s.` };
  }
  // The base under the chat's worktree may be the one that is gone: its row
  // reads ready until a worktree is asked of it.
  const worktree = await worktreeOfBase(
    fresh,
    freshChat,
    settled,
    actor,
    target,
    started + CLONE_WAIT_MS
  );
  if (!worktree.ok) return { ok: false, message: worktree.message };
  return {
    ok: true,
    workspaceId: worktree.worktree.id,
    seconds: seconds(),
    how: worktree.recloned || ('cloned' in base && base.cloned) ? 'cloned' : 'adopted',
  };
}

/**
 * A code chat's turn is a working session, not an answer: it may run a
 * test suite several times, read across a repository, and hand tasks to
 * sub-agents. Its limits are set far above an ordinary chat's — for now
 * effectively unlimited; an organisation-level allowance per day or
 * week is the place for a ceiling when one is wanted.
 */
export const CODE_TURN_LIMITS: Partial<TurnLimits> = {
  maxIterations: 1_000,
  wallClockMs: 6 * 60 * 60_000,
  toolResultMaxChars: 120_000,
};

/**
 * The answer to a code_* call in a turn that has no code tools — a call
 * the model makes from its memory of earlier turns. Without it the call
 * goes looking for a connector's tool of that name and comes back as
 * "could not be reached", which says nothing. Handed to the runner as the
 * tools this turn goes without (turn-runner.ts `unavailable`).
 */
export function codeToolsRefusal(prompt: {
  notReady: string | null;
  starting: boolean;
}): Pick<ReadonlyMap<string, string>, 'has' | 'get'> {
  const why = prompt.notReady ?? 'not ready';
  const message = prompt.starting
    ? `No code_* tool can run in this turn: the project’s sandbox is still starting (${why}). Do not call another. ${SANDBOX_STARTING_ADVICE}`
    : `No code_* tool can run in this turn: the project’s checkout is not usable right now (${why}). Do not call another; tell the person, and the next message tries again.`;
  const isCodeTool = (name: string) => name.startsWith('code_');
  return { has: isCodeTool, get: (name) => (isCodeTool(name) ? message : undefined) };
}

export interface CodeTurnContext {
  tools: LocalTool[];
  prompt: {
    repoFullName: string;
    branch: string;
    ready: boolean;
    notReady: string | null;
    /**
     * Not ready because the project's sandbox is still coming up (after a
     * release, a restart): the model is told to sleep and look again
     * rather than to give up on the repository.
     */
    starting: boolean;
    envNames: string[];
    /** The checkout is being cloned as this turn's first step. */
    clonedNow: boolean;
    /** The code_service_* tools are in the turn: containers may be started beside the checkout. */
    servicesEnabled: boolean;
    /** The person's setting: the chat watches the pipeline of a pull request it opens, unasked. */
    watchPullRequests: boolean;
    /**
     * A local code project (lib/code/local/turn.ts): the person's own
     * machine the tools run on, null while none is connected. Absent for
     * a project with a checkout.
     */
    machine?: { label: string; root: string } | null;
  };
  /** The clone to run before the model speaks; null when the checkout is already usable. */
  prelude: PreludeStep | null;
}

export async function codeProjectContext(
  project: ProjectRow,
  actor: {
    subject: string;
    origin?: string;
    auto?: boolean;
    chat: Chat;
    /** The session's roles, for the note turn that wakes the chat when its checkout is ready. */
    roles?: string[];
    /**
     * The chatting person's role on the project. A viewer's chat gets the
     * tools that read the checkout and none that change it, the repository
     * or its pipelines — the same line the project's own routes draw
     * (route-access.ts, pipelines-access.ts). Absent means unrestricted.
     */
    projectRole?: ResourceRole;
  },
  options: { quickWaitMs?: number } = {}
): Promise<CodeTurnContext | null> {
  if (project.kind !== 'code' || !project.repo) return null;
  const target = codeProjectTarget(project.id);
  const envNamesNone: string[] = [];
  const servicesEnabled = await sandboxServicesEnabled();
  // Read each turn, so switching it in Preferences shows in the next message.
  const watchPullRequests = (await getCodeWatchPrefs(actor.subject, { fresh: true }))
    .watchPipelines;
  const base = {
    repoFullName: project.repo.fullName,
    branch: project.repo.branch,
    envNames: envNamesNone,
    clonedNow: false,
    servicesEnabled,
    watchPullRequests,
  };
  const unavailable = (notReady: string, extra: { starting?: boolean } = {}) => ({
    tools: [],
    prompt: { ...base, ready: false, notReady, starting: extra.starting === true },
    prelude: null,
  });
  if (!(await sandboxWorkspacesEnabled())) {
    return unavailable('code workspaces are not enabled for this organization');
  }

  // The project's clone as it is: present and usable, still cloning, or
  // gone (never cloned, failed, or retired by the worker's sweep).
  const resolvedBase = await resolveBase(project, actor, target);
  if (!resolvedBase.ok) {
    // Either the sandbox gave no answer about the checkout it has, or there
    // was none and the clone could not be started: the message says which.
    return unavailable(`the checkout could not be prepared: ${resolvedBase.message}`, {
      starting: resolvedBase.starting === true,
    });
  }
  let clonedNow = 'cloned' in resolvedBase && resolvedBase.cloned === true;
  let baseWorkspace = resolvedBase.val;

  // The chat works in a worktree of that clone, made now when the clone is
  // ready, or by the first step below once it is.
  let workspace = baseWorkspace;
  if (baseWorkspace.status === 'ready') {
    const worktree = await ensureChatWorktree(project, actor.chat, baseWorkspace, actor);
    if (worktree.ok) {
      workspace = worktree.val;
    } else if (baseLost(worktree)) {
      // The clone's row reads ready and the worker no longer has its files
      // (a sandbox restarted or replaced without them): cloned again here,
      // and the turn's first step below waits for it as for any clone.
      const again = await resolveBase(project, actor, target, { notId: baseWorkspace.id });
      if (!again.ok) {
        return unavailable(`the repository could not be cloned again: ${again.message}`, {
          starting: again.starting === true,
        });
      }
      clonedNow = true;
      baseWorkspace = again.val;
      workspace = baseWorkspace;
    } else {
      return unavailable(`the chat's worktree could not be made: ${worktree.message}`, {
        starting: worktree.status === 503,
      });
    }
  }
  const workspaceRef = { id: workspace.id };

  // The org's roster, read once per turn: the orchestrator picks a
  // sub-agent's model from it per task (delegate.ts) — the same enabled
  // rows the composer's own picker offers.
  const [env, subagentModels, previewHost, salesforce] = await Promise.all([
    sbEnvList(target),
    listChatModels(),
    codePreviewHost(),
    hasSalesforceAdminConnection(actor.subject),
  ]);
  const envNames = env.ok ? env.val.map((variable) => variable.name) : [];
  const allTools = codeTools({
    target,
    workspaceId: workspace.id,
    workspaceRef,
    repoFullName: project.repo.fullName,
    repoProvider: project.repo.provider,
    origin: actor.origin ?? getPublicBaseUrl() ?? '',
    ...(previewHost ? { previewHost } : {}),
    recover: (lostId) => recoverCheckout(project, actor.chat, actor, target, lostId),
    servicesEnabled,
    ...(salesforce ? { salesforce: true } : {}),
    ...(actor.auto ? { auto: true } : {}),
    subagentModels: subagentModels.map(({ id, label, provider, model, isDefault }) => ({
      id,
      label,
      provider,
      model,
      isDefault,
    })),
  });
  const tools =
    actor.projectRole === 'viewer' ? allTools.filter((tool) => tool.readOnly === true) : allTools;

  // A clone in flight — this turn's or an earlier one's — is the turn's
  // first step: it waits a little, makes the chat's worktree, and answers
  // the way a tool would. A clone that takes longer than that is handed to
  // the background (checkout.ts): the model is told to say so and end its
  // turn, and a note turn wakes the chat when the checkout is ready.
  if (baseWorkspace.status === 'cloning') {
    const repoFullName = project.repo.fullName;
    const started = Date.now();
    const quickWaitMs = options.quickWaitMs ?? CLONE_QUICK_WAIT_MS;
    const prelude: PreludeStep = {
      name: CLONE_STEP_NAME,
      input: {
        repository: repoFullName,
        branch: project.repo.branch || '(default)',
        ...(clonedNow ? {} : { resumed: true }),
      },
      async run() {
        const current = await awaitClone(target, baseWorkspace, started + quickWaitMs);
        if (!current) return errorResult('The checkout disappeared while cloning.');
        const seconds = Math.round((Date.now() - started) / 1000);
        if (current.status === 'ready') {
          const worktree = await ensureChatWorktree(project, actor.chat, current, actor);
          if (!worktree.ok) {
            return errorResult(
              `The repository was cloned, but this chat's worktree could not be made: ${worktree.message}. The code_* tools cannot work until it is; the next turn tries again.`
            );
          }
          workspaceRef.id = worktree.val.id;
          return textResult(
            `Cloned ${repoFullName} @ ${current.branch} — ${bytes(current.sizeBytes)} on the sandbox${current.worker ? ` (worker ${current.worker})` : ''}, ${seconds}s. This chat works in its own worktree, on ${worktree.val.branch}; the code_* tools work in it now.`
          );
        }
        if (current.status === 'failed') {
          return errorResult(
            `The clone failed: ${current.error ?? 'unknown reason'}. The code_* tools cannot work until it is cloned; the next chat tries again.`
          );
        }
        registerCheckoutWake({
          chatId: actor.chat.id,
          session: { subject: actor.subject, roles: actor.roles ?? [] },
          ...(actor.origin ? { origin: actor.origin } : {}),
        });
        return textResult(
          `${repoFullName} is still being cloned into the sandbox (${seconds}s so far) and the clone continues in the background. ` +
            'Do not call any code_* tool in this turn — it would only wait. Tell the person in a sentence that the repository is still being checked out and that you will carry on as soon as it is ready, then end your turn. ' +
            'You will be woken automatically with a note in this chat when the checkout is ready (or if it fails), and can then do what they asked.'
        );
      },
    };
    return {
      tools,
      prompt: { ...base, envNames, clonedNow, ready: true, notReady: null, starting: false },
      prelude,
    };
  }
  return {
    tools,
    prompt: {
      ...base,
      branch: workspace.branch,
      envNames,
      clonedNow,
      ready: true,
      notReady: null,
      starting: false,
    },
    prelude: null,
  };
}
