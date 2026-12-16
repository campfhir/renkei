/**
 * why: these tools run in-process rather than over MCP because they act on
 * chat-owned state (attachments, space memory) that the MCP surface has no
 * reason to know about.
 *
 * invariant: no local name collides with a connector prefix, so the runner can
 * dispatch to a local executor first without shadowing anything.
 */

import type { LlmToolDef, LlmUsage, ResolvedLlm } from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import type { McpToolResult } from '@renkei/mcp-client';
import type { ImageUsageReport } from '@/lib/image/usage';
import type { SubagentRecorder } from './subagent-runs';
import type { ContentCipher } from './content-crypto';
import type { WidgetDecisionState } from './views';
import type { ActorFields } from '@renkei/db';
import { logger } from '@/lib/logger';

export interface LocalToolContext {
  subject: string;
  /**
   * invariant: resolved by the server-side turn that builds this context, never
   * looked up here. This module is shared with the browser bundle (a UI model
   * imports its result helpers), so it may import nothing that reaches the data
   * store. Absent, log lines name the subject.
   */
  actor?: ActorFields;
  /**
   * invariant: the roles of the session the turn runs as, which a chat
   * suspended on its tasks is woken with. Absent, a woken turn has none.
   */
  roles?: string[];
  /**
   * invariant: absent means the chat's own model, not a sub-agent it handed
   * work to.
   */
  taskActor?: 'assistant' | 'subagent';
  /**
   * invariant: keeps the turn's tool surface (its MCP token) alive past the
   * turn's own end, for work the turn started in the background (a background
   * sub-agent). Call the returned function when that work is done. Absent,
   * nothing may outlive the turn.
   */
  holdTurn?: () => () => void;
  chatId: string;

  cipher: ContentCipher;
  spaceId: string | null;
  /** invariant: a temporary chat has no memory or recall tools. */
  temporary?: boolean;
  /**
   * invariant: the same sandbox scratch space the chat's token gives the
   * sandbox_* tools; absent, the person's own.
   */
  sandboxScope?: string;
  /** invariant: set only when the chat is in a space; it seals the space's memory and files. */
  spaceCipher?: ContentCipher;
  /**
   * invariant: scheme and host with no trailing slash. Absent, a tool resolves
   * the deployment's declared address itself.
   *
   * why: the app stands behind a proxy, so a path alone would not survive being
   * copied out of the thread.
   */
  origin?: string;
  /** invariant: an IANA zone, from the person's browser; absent or null, days are cut in UTC. */
  timeZone?: string | null;
  /** why: a commit author needs an email. */
  userEmail?: string | null;
  /** invariant: org read-only mode; local tools that write refuse under it. */
  readOnly: boolean;
  /**
   * invariant: absent, tools that run a bounded loop of their own (a code
   * space's sub-agent) refuse.
   */
  llm?: ResolvedLlm;
  /**
   * invariant: `model` is what spent the tokens when that is not the turn's own
   * model (a sub-agent on a model of its own); absent, the turn's model is
   * stamped.
   */
  /**
   * invariant: the person's own message that opened this turn, word for word;
   * the image tool sends it to the image model as the prompt. Absent when there
   * is no such message, and the tool then refuses.
   */
  userPrompt?: string;

  recordImageUsage?: (report: ImageUsageReport) => Promise<void>;
  recordUsage?: (
    usage: LlmUsage,
    model?: LlmCallModel | null,
    /** invariant: wall time of the model call the usage came from. */
    durationMs?: number
  ) => Promise<void>;
  /**
   * invariant: the turn's own channel, already open, for a tool that runs a
   * long operation of its own (chat_compact). Absent for a context with no turn
   * behind it (none today).
   */
  emitProgress?: (progress: { foldedSoFar: number; totalToFold: number }) => void;
  /**
   * why: announced on the turn's own channel, so the card open in the thread
   * flips to the receipt as the tool returns rather than on the next reload.
   * Absent for a context with no turn behind it.
   */
  emitWidgetDecision?: (decision: { stateKey: string; state: WidgetDecisionState }) => void;
  /**
   * why: sent on the turn's own channel, so the page open on the thread
   * re-renders what depends on the changed documents (the theme, the
   * line-number gutter, the default toolset) as the tool returns rather than on
   * the next full load. Absent for a context with no turn behind it.
   */
  emitPreferencesChanged?: (change: { documents: string[] }) => void;
  /**
   * invariant: the runner sets it per call, so a tool that keeps a record of
   * its own (a sub-agent's run) can key that record to the call the thread
   * shows.
   */
  toolUseId?: string;
  /** invariant: absent, a code chat's sub-agents do not record their runs. */
  subagents?: SubagentRecorder;
  /**
   * invariant: fires when the turn is stopped (the person's Stop, or the
   * process shutting down) while this call is in flight. A tool that waits on
   * something long passes it down so the work actually stops, rather than
   * running on unseen after the turn has ended. Absent for a context with no
   * turn behind it.
   */
  signal?: AbortSignal;
}

export interface LocalTool {
  def: LlmToolDef;
  /**
   * invariant: the tool changes nothing, so the runner may run it beside other
   * reads of the same round. Absent means it acts.
   */
  readOnly?: boolean;
  /**
   * invariant: the tool acts, but several calls of it in one round do not
   * depend on each other, so the runner runs them side by side (a code space's
   * sub-agents: each is a loop of its own that can run for an hour). Each call
   * is still asked for where acting calls are.
   */
  concurrent?: boolean;
  /**
   * why: a tool that runs a bounded loop of its own (a code space's sub-agent)
   * can legitimately take far longer than the turn's `toolTimeoutMs`. Racing it
   * against that default would abandon it mid-work, left running unseen while
   * the caller is told it failed. Absent, the turn's own limit applies.
   */
  timeoutMs?: number;
  /**
   * invariant: the tool's schema reaches the model only once find_tools
   * surfaces it. Absent, the tool is offered on every turn.
   *
   * why: for tools every chat has but few turns need, so their schemas do not
   * ride on every request.
   */
  deferred?: boolean;
  /**
   * invariant: a `ui://` widget template. The result's structuredContent is the
   * card's data, the way an MCP tool's `_meta.ui.resourceUri` binds one.
   * Absent, the result is text only.
   */
  uiResourceUri?: string;
  execute(input: Record<string, unknown>, context: LocalToolContext): Promise<McpToolResult>;
}

export interface LocalToolSet {
  has(name: string): boolean;
  /** invariant: a `deferred` tool is in the set but not in this list. */
  defs(): LlmToolDef[];

  readOnlyNames(): string[];

  concurrentNames(): string[];

  widgetResourceUris(): Array<readonly [string, string]>;
  /** invariant: null when the turn's own limit applies. */
  timeoutMsFor(name: string): number | null;
  run(name: string, input: unknown, context: LocalToolContext): Promise<McpToolResult>;
}

/**
 * invariant: a result's meta key asking the runner to end the turn once this
 * round's results are written, as a reply with no calls would (chat_task_wait:
 * the chat suspends until its tasks finish).
 */
export const END_TURN_META = 'endTurn';

export function endsTurn(result: McpToolResult): boolean {
  return !result.isError && result.meta?.[END_TURN_META] === true;
}

export function textResult(text: string, meta: Record<string, unknown> = {}): McpToolResult {
  return { content: [{ type: 'text', text }], isError: false, meta };
}

export function errorResult(text: string): McpToolResult {
  return { content: [{ type: 'text', text }], isError: true, meta: {} };
}

export function createLocalToolSet(tools: LocalTool[]): LocalToolSet {
  const byName = new Map(tools.map((tool) => [tool.def.name, tool]));
  return {
    has: (name) => byName.has(name),
    defs: () =>
      [...byName.values()].filter((tool) => tool.deferred !== true).map((tool) => tool.def),
    readOnlyNames: () =>
      [...byName.values()].filter((tool) => tool.readOnly === true).map((tool) => tool.def.name),
    concurrentNames: () =>
      [...byName.values()]
        .filter((tool) => tool.concurrent === true && tool.readOnly !== true)
        .map((tool) => tool.def.name),
    widgetResourceUris: () =>
      [...byName.values()].flatMap((tool) =>
        tool.uiResourceUri ? [[tool.def.name, tool.uiResourceUri] as const] : []
      ),
    timeoutMsFor: (name) => byName.get(name)?.timeoutMs ?? null,
    async run(name, input, context) {
      const tool = byName.get(name);
      if (!tool) return errorResult(`Unknown tool ${name}.`);
      const args: Record<string, unknown> = {};
      if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
        for (const [key, value] of Object.entries(input)) args[key] = value;
      }
      try {
        return await tool.execute(args, context);
      } catch (error) {
        logger.error(
          "the tool {tool} threw in {actor}'s chat; the model was told it failed: {error}",
          {
            component: 'chat/tools',
            ...(context.actor ?? {
              subject: context.subject,
              user: context.subject,
              email: null,
              actor: context.subject,
            }),
            chatId: context.chatId,
            tool: name,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
          }
        );
        return errorResult(
          `${name} failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    },
  };
}
