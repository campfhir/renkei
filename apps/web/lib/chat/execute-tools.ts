/**
 * `execute_tools`: the chat's model writes one JavaScript program that
 * calls the chat's tools as functions, and only what the program returns
 * or prints comes back. Reading twelve tickets and totalling them is then
 * one call of the model's rather than thirteen, the twelve results never
 * enter its context, and what is done with them — the join, the filter,
 * the count — is done by a program, the same way every time, rather than
 * by a model retyping what it read.
 *
 * The program runs in the sandbox with no network (apps/worker-sandbox,
 * tool-scripts.ts) and so cannot call anything itself: each call it asks
 * for comes here, and THIS process makes it — the turn's own local tools
 * and its own connector client, under the turn's own layers. What a
 * script may call and what it is told when it may not is
 * execute-tools.model.ts: as a code space's Auto mode decides, with a
 * refusal where Auto mode would stop and ask.
 *
 * The run is kept the way a helper bot's is (subagent-runs.ts): each
 * call the script made and what it got, keyed to this call, for the card
 * in the thread. Nothing of that record is read back into a model.
 */

import type { LlmToolDef } from '@renkei/agent-llm';
import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import {
  TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
  TOOL_SCRIPT_MAX_CALLS,
  TOOL_SCRIPT_MAX_TIMEOUT_MS,
  toolScriptTimeoutMs,
  validateScriptCode,
} from '@renkei/connector-sandbox';
import {
  clientFailure,
  sbRunToolScript,
  type SandboxTarget,
  type WireToolScriptCall,
} from '@renkei/sandbox-client';
import { errorResult, type LocalTool, type LocalToolContext } from './local-tools';
import {
  SCRIPT_CONCURRENCY,
  SCRIPT_SUMMARY_MAX_CHARS,
  decideScriptCall,
  refusedAnswer,
  scriptAnswerOf,
  scriptFailed,
  scriptReport,
  scriptSummaryOf,
  scriptTranscript,
  type ScriptAnswer,
  type ScriptCallRecord,
  type ScriptSurface,
} from './execute-tools.model';
import { EXECUTE_TOOLS_TOOL } from './subagent-tools';

export { EXECUTE_TOOLS_TOOL } from './subagent-tools';

/** What one of the script's connector calls may take; a local tool's own limit wins. */
const CALL_TIMEOUT_MS = 120_000;
/** Files one script's calls may hand the chat. */
const SCRIPT_MAX_DOCUMENTS = 50;
/** How often the kept record is brought up to date while a script runs. */
const PROGRESS_EVERY_MS = 1_000;
/** Past the script's own longest run, so the turn's per-tool race never fires on one still going. */
export const EXECUTE_TOOLS_TIMEOUT_MS = TOOL_SCRIPT_MAX_TIMEOUT_MS + 90_000;

export interface ExecuteToolsOptions {
  /** What a script may call (execute-tools.model.ts), built from the turn's tools and layers. */
  surface: ScriptSurface;
  /** The turn's connector client; null in a chat with no connector tools. */
  mcp: McpClient | null;
  /**
   * The turn's own local tools, by name: run through the turn's set, so
   * a script's call is counted like any other. Null for a name that is
   * not one of them.
   */
  local(name: string): {
    timeoutMs: number | null;
    run(args: Record<string, unknown>, context: LocalToolContext): Promise<McpToolResult>;
  } | null;
  /** Runs the program; the sandbox's, or a fake in tests. */
  runScript?: typeof sbRunToolScript;
  now?: () => number;
}

const DESCRIPTION =
  'Run a JavaScript program that calls this chat’s tools itself, and get back only what it ' +
  'returns or prints. Use it whenever a task takes several tool calls whose results you would ' +
  'only pass along, filter, join or count — reading every ticket a search found, checking a ' +
  'list of pages, totalling across systems: one call here instead of one per item, done the ' +
  'same way every time, with none of the raw results in this conversation. For a single call, ' +
  'or when you need to read a result and think before the next, call the tool directly.\n\n' +
  'The code is the body of an async function. `tools.<name>(args)` calls any tool of this ' +
  'chat by its exact name with the arguments its schema takes, and resolves to ' +
  '`{ text, data }`: `text` is what the tool says, `data` its structured answer when it has ' +
  'one (or its text parsed, when that is JSON), else null — check before relying on a field. ' +
  'A tool that fails rejects with an Error carrying its message; catch it where one failure ' +
  'should not end the run. Use `Promise.all` for calls that do not depend on each other. ' +
  '`return` a value (JSON) and/or `console.log` what you need; keep it to what you will ' +
  'actually use. There is no network, no filesystem worth using and no `require` of packages: ' +
  'the tools are the only way out.\n\n' +
  'Tools that only read run freely. A tool that creates, changes or sends something runs ' +
  'only if the person lets it run without asking; otherwise the call rejects and says so — ' +
  'make that call yourself afterwards, outside the script. Tools that show the person a card ' +
  'or a form, or hand work to a bot, cannot be called from a script. ' +
  `A script makes at most ${TOOL_SCRIPT_MAX_CALLS} calls and runs for ` +
  `${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}s unless timeoutSeconds says longer. ` +
  'If it fails partway, the calls it already made were made: read the result before running it again.';

export const EXECUTE_TOOLS_DEF: LlmToolDef = {
  name: EXECUTE_TOOLS_TOOL,
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        minLength: 1,
        maxLength: SCRIPT_SUMMARY_MAX_CHARS,
        description:
          'What this does, for the person, in a few plain words: "Reading the 12 open tickets and totalling hours".',
      },
      code: {
        type: 'string',
        minLength: 1,
        description: 'The body of an async function, in JavaScript, with `tools` in scope.',
      },
      timeoutSeconds: {
        type: 'integer',
        minimum: 5,
        maximum: TOOL_SCRIPT_MAX_TIMEOUT_MS / 1000,
        description: `How long it may run (default ${TOOL_SCRIPT_DEFAULT_TIMEOUT_MS / 1000}).`,
      },
    },
    required: ['summary', 'code'],
  },
};

/** At most `limit` of `work` at once; the rest in the order they came. */
function limiter(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, tool: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${tool} did not answer within ${Math.round(ms / 1000)}s`)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

function sandboxTargetOf(context: LocalToolContext): SandboxTarget {
  return context.sandboxScope
    ? { subject: context.subject, scope: context.sandboxScope }
    : { subject: context.subject };
}

export function executeToolsTool(options: ExecuteToolsOptions): LocalTool {
  const runScript = options.runScript ?? sbRunToolScript;
  const now = options.now ?? Date.now;
  return {
    def: EXECUTE_TOOLS_DEF,
    // It may act, so it runs alone and in the model's order; it is never
    // asked for itself (start-turn.ts allows it for the chat), because
    // each call inside it is decided on its own.
    timeoutMs: EXECUTE_TOOLS_TIMEOUT_MS,
    async execute(input, context: LocalToolContext) {
      const code = validateScriptCode(input.code);
      if (!code.ok) return errorResult(code.message);
      const summary = scriptSummaryOf(input.summary);
      const timeoutMs = toolScriptTimeoutMs(
        typeof input.timeoutSeconds === 'number' ? input.timeoutSeconds * 1000 : undefined
      );
      const toolUseId = context.toolUseId ?? '';
      const calls: ScriptCallRecord[] = [];
      // Files the script's calls handed back (a document written, a chart
      // drawn): kept for the chat as any call's are, and not read back to
      // the model, which asked for a program so that it would not be.
      const documents: unknown[] = [];
      const keep = (result: McpToolResult): McpToolResult => {
        const handed = result.meta.renkeiDocuments;
        if (Array.isArray(handed)) {
          documents.push(...handed.slice(0, SCRIPT_MAX_DOCUMENTS - documents.length));
        }
        return result;
      };
      const recorder = toolUseId ? context.subagents : undefined;
      const runId =
        (await recorder?.start({
          toolUseId,
          task: summary || 'A tool script',
          instructions: null,
          readOnly: false,
          maxSteps: 1,
          model: null,
        })) ?? null;
      // The record follows the run for whoever has the card open, but not
      // on every call of a script that makes two hundred: the whole of it
      // is written at the end either way.
      let toldAt = 0;
      const told = async (lastTool: string): Promise<void> => {
        if (!runId || now() - toldAt < PROGRESS_EVERY_MS) return;
        toldAt = now();
        await recorder?.progress(runId, {
          steps: 1,
          toolCalls: calls.length,
          lastTool,
          usage: { inputTokens: 0, outputTokens: 0 },
          transcript: scriptTranscript(toolUseId, calls),
        });
      };

      const inTurn = limiter(SCRIPT_CONCURRENCY);
      const call = async (asked: WireToolScriptCall): Promise<ScriptAnswer> => {
        const decision = decideScriptCall(options.surface, asked.tool);
        const startedAt = now();
        let answer: ScriptAnswer;
        if (!decision.run) {
          answer = refusedAnswer(decision.why);
        } else {
          answer = await inTurn(async () => {
            try {
              const local = options.local(asked.tool);
              if (local) {
                return scriptAnswerOf(
                  keep(
                    await withTimeout(
                      local.run(asked.args, {
                        ...context,
                        // Its own record is this run's; a tool inside it keeps none.
                        subagents: undefined,
                        toolUseId: `${toolUseId}:${asked.id}`,
                      }),
                      local.timeoutMs ?? CALL_TIMEOUT_MS,
                      asked.tool
                    )
                  )
                );
              }
              if (!options.mcp)
                return refusedAnswer(`${asked.tool} is not available in this chat.`);
              return scriptAnswerOf(
                keep(
                  await options.mcp.callTool(
                    asked.tool,
                    asked.args,
                    CALL_TIMEOUT_MS,
                    context.signal
                  )
                )
              );
            } catch (error) {
              return refusedAnswer(
                `${asked.tool} failed: ${error instanceof Error ? error.message : String(error)}`
              );
            }
          });
        }
        calls.push({
          id: asked.id,
          tool: asked.tool,
          args: asked.args,
          answer,
          refused: !decision.run,
          durationMs: now() - startedAt,
        });
        await told(asked.tool);
        return answer;
      };

      const finish = async (failed: boolean, report: string, error: string | null) => {
        if (runId) {
          await recorder?.finish(runId, {
            status: context.signal?.aborted ? 'interrupted' : failed ? 'failed' : 'completed',
            transcript: scriptTranscript(toolUseId, calls),
            report,
            error,
            steps: 1,
            toolCalls: calls.length,
          });
        }
      };

      const meta = (): Record<string, unknown> =>
        documents.length ? { renkeiDocuments: documents, renkeiDocumentsShown: false } : {};

      const ran = await runScript(
        sandboxTargetOf(context),
        { code: code.code, timeoutMs },
        { onCall: call, signal: context.signal }
      );
      if (!ran.ok) {
        const message =
          ran.err.kind === 'op' && ran.err.message
            ? ran.err.message
            : clientFailure(ran.err).message;
        const text = `The script could not be run: ${message}${
          calls.length ? ` ${scriptReport({ ...NOT_FINISHED, timeoutMs }, calls)}` : ''
        }`;
        await finish(true, text, message);
        return { ...errorResult(text), meta: meta() };
      }
      const report = scriptReport(ran.val, calls);
      const failed = scriptFailed(ran.val);
      await finish(failed, report, failed ? 'The script did not finish.' : null);
      return { content: [{ type: 'text', text: report }], isError: failed, meta: meta() };
    },
  };
}

/** A run the sandbox never reported the end of. */
const NOT_FINISHED = {
  exitCode: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  interrupted: true,
  truncated: false,
};
