/**
 * The HTTP verb for scripts over staged files — dispatched from
 * server.ts under `/v1/scripts/*`, the same bearer-keyed,
 * (tenantId, subject)-scoped JSON POST shape as every other sandbox
 * operation. One verb, `run`: the script's text, which staged files to
 * hand it, how long it may take; the answer is its exit, both streams,
 * what it was given and what it left behind, already staged.
 *
 * Closed when not enabled (503 `scripts_unavailable`), like every other
 * optional family — and closed the same way, with the reason, when the
 * worker cannot isolate a run's network and the operator has not opted in
 * (features.ts, decideScriptsFor). A caller that goes away before the answer — the chat
 * turn behind the call was stopped — takes the script with it: its
 * process tree is killed rather than left to run to its timeout unseen.
 *
 * Two more verbs carry a tool script (tool-scripts.ts), under the same
 * switches. `tools/run` answers with a stream, one JSON object per line:
 * a `call` for each tool the program asks for, carrying the run's id, and
 * `done` with its exit, streams and return value. `tools/answer`
 * is how the caller answers a `call`: the run's id, the call's id and
 * what the tool said. A caller is always routed to one instance
 * (@renkei/sandbox-client's routing.ts), so the answer reaches the worker
 * holding the run; a run's id is a fresh UUID only its caller was told,
 * and an answer is taken only from the subject that started it.
 */

import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  scriptTimeoutMs,
  TOOL_SCRIPT_BEAT_MS,
  toolScriptAnswerOf,
  toolScriptTimeoutMs,
  validateInputFileIds,
  validateScriptCode,
  type SandboxFileSummary,
  type ToolScriptAnswer,
} from '@renkei/connector-sandbox';
import { isRecord } from '@renkei/guards';
import type * as store from './store';
import { scopeOf } from './scope';
import { ScriptRunError, type ScriptRunner } from './scripts';
import type { ToolScriptRunner } from './tool-scripts';
import { decideScriptsFor, type OrgFeaturesLookup, type SandboxCapabilities } from './features';
import type { NetworkIsolation } from './workspaces';
import { logErrorResponse } from './request-log';

export interface ScriptHandlerDeps {
  /** The runner, or null when this worker has no interpreter. */
  runner: ScriptRunner | null;
  /** The tool script runner, or null when this worker cannot run commands. */
  toolRunner?: ToolScriptRunner | null;
  /** What this worker can do about scripts (features.ts), found at boot. */
  capability: SandboxCapabilities['scripts'];
  /** How a run is started with no network; null means it would have this container's. */
  networkIsolation: NetworkIsolation | null;
  /** The organization's switches, asked per request. */
  orgFeatures: OrgFeaturesLookup;
}

type Body = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendError(response: ServerResponse, status: number, type: string, message?: string): void {
  logErrorResponse(status, type, message);
  sendJson(response, status, { error: { type, message } });
}

function targetOf(body: Body): store.SandboxTarget | null {
  const subject = str(body.subject);
  const scope = scopeOf(body.scope);
  if (!subject || scope === null) return null;
  return scope ? { subject, scope } : { subject };
}

function fileWire(summary: SandboxFileSummary) {
  return {
    id: summary.id,
    filename: summary.filename,
    contentType: summary.contentType,
    sizeBytes: summary.sizeBytes,
    source: summary.source,
    batchId: summary.batchId,
    createdAt: summary.createdAt.toISOString(),
    expiresAt: summary.expiresAt.toISOString(),
  };
}

const REFUSAL_STATUS = { not_found: 404, too_large: 413, busy: 429 } as const;

export function createScriptHandlers(deps: ScriptHandlerDeps) {
  async function run(body: Body, response: ServerResponse): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    // Decided per request (features.ts): the boot-time capability and the
    // organization's own two switches, closed unless both say yes.
    const decision = decideScriptsFor(
      deps.capability,
      deps.networkIsolation,
      await deps.orgFeatures()
    );
    const runner = deps.runner;
    if (!decision.serve || !runner) {
      return sendError(
        response,
        503,
        'scripts_unavailable',
        decision.serve ? 'Scripts are unavailable on this deployment.' : decision.message
      );
    }
    const code = validateScriptCode(body.code);
    if (!code.ok) return sendError(response, 400, 'bad_request', code.message);
    const files = validateInputFileIds(body.files);
    if (!files.ok) return sendError(response, 400, 'bad_request', files.message);
    const timeoutMs = scriptTimeoutMs(body.timeoutMs);

    const gone = new AbortController();
    response.on('close', () => {
      if (!response.writableFinished) gone.abort();
    });

    let outcome: Awaited<ReturnType<ScriptRunner['run']>>;
    try {
      outcome = await runner.run(target, {
        code: code.code,
        fileIds: files.ids,
        timeoutMs,
        signal: gone.signal,
      });
    } catch (error) {
      if (error instanceof ScriptRunError) {
        return sendError(
          response,
          REFUSAL_STATUS[error.refusal.type],
          error.refusal.type,
          error.refusal.message
        );
      }
      throw error;
    }
    sendJson(response, 200, {
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      timedOut: outcome.timedOut,
      interrupted: outcome.interrupted,
      truncated: outcome.truncated,
      durationMs: outcome.durationMs,
      timeoutMs: outcome.timeoutMs,
      inputs: outcome.inputs,
      outputs: outcome.outputs.map(fileWire),
      skippedOutputs: outcome.skippedOutputs,
      networkIsolated: outcome.networkIsolated,
      uidIsolated: outcome.uidIsolated,
    });
  }

  /** The tool scripts running now: who started each, and the calls it waits on. */
  const toolRuns = new Map<
    string,
    {
      subject: string;
      waiting: Map<number, (answer: ToolScriptAnswer) => void>;
      /** Asks the program to stop and wrap up (tool-scripts.ts). */
      stop: AbortController;
    }
  >();

  async function runTools(body: Body, response: ServerResponse): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    // Built in: the organization's switch for Python scripts does not
    // gate these. Its word on a run with this container's network does.
    const decision = decideScriptsFor(
      deps.toolRunner ? (deps.networkIsolation ? 'isolated' : 'network_only') : 'none',
      deps.networkIsolation,
      { ...(await deps.orgFeatures()), scripts: true }
    );
    const runner = deps.toolRunner;
    if (!decision.serve || !runner) {
      return sendError(
        response,
        503,
        'scripts_unavailable',
        decision.serve ? 'Tool scripts are unavailable on this deployment.' : decision.message
      );
    }
    const code = validateScriptCode(body.code);
    if (!code.ok) return sendError(response, 400, 'bad_request', code.message);

    const gone = new AbortController();
    response.on('close', () => {
      if (!response.writableFinished) gone.abort();
    });
    const runId = randomUUID();
    const stop = new AbortController();
    const waiting = new Map<number, (answer: ToolScriptAnswer) => void>();
    let streaming = false;
    const say = (message: Record<string, unknown>): void => {
      if (!streaming) {
        streaming = true;
        response.writeHead(200, {
          'content-type': 'application/x-ndjson',
          'cache-control': 'no-store',
          // A proxy in between must hand each line on as it is written.
          'x-accel-buffering': 'no',
        });
      }
      response.write(`${JSON.stringify(message)}\n`);
    };
    toolRuns.set(runId, { subject: target.subject, waiting, stop });
    // A program that waits a long while on nothing still has a caller:
    // a line now and then keeps whatever sits in between from hanging up.
    const beat: { timer?: ReturnType<typeof setInterval> } = {};
    try {
      const outcome = await runner.run(target, {
        code: code.code,
        timeoutMs: toolScriptTimeoutMs(body.timeoutMs),
        ...(isRecord(body.saved) ? { saved: body.saved } : {}),
        onStep: (step) => say({ type: 'step', runId, ...step }),
        signal: gone.signal,
        stop: stop.signal,
        onStarted: () => {
          say({ type: 'started', runId });
          beat.timer = setInterval(() => say({ type: 'beat' }), TOOL_SCRIPT_BEAT_MS);
          beat.timer.unref();
        },
        onCall: (call) =>
          new Promise<ToolScriptAnswer>((resolve) => {
            waiting.set(call.id, resolve);
            say({
              type: 'call',
              runId,
              id: call.id,
              tool: call.tool,
              args: call.args,
              ...(call.step ? { step: call.step } : {}),
            });
          }),
      });
      say({
        type: 'done',
        exitCode: outcome.exitCode,
        signal: outcome.signal,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        timedOut: outcome.timedOut,
        interrupted: outcome.interrupted,
        truncated: outcome.truncated,
        durationMs: outcome.durationMs,
        timeoutMs: outcome.timeoutMs,
        stopped: outcome.stopped,
        calls: outcome.calls,
        ...(outcome.returned ? { returned: outcome.returned.value } : {}),
        networkIsolated: outcome.networkIsolated,
        uidIsolated: outcome.uidIsolated,
      });
      response.end();
    } catch (error) {
      if (error instanceof ScriptRunError && !streaming) {
        return sendError(
          response,
          REFUSAL_STATUS[error.refusal.type],
          error.refusal.type,
          error.refusal.message
        );
      }
      if (!streaming) throw error;
      say({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
      response.end();
    } finally {
      clearInterval(beat.timer);
      toolRuns.delete(runId);
    }
  }

  /**
   * The caller asks a run of its own to stop: the program is told, has a
   * few seconds to return what it has, and the run's stream then ends
   * with its outcome as any run's does.
   */
  async function stopTools(body: Body, response: ServerResponse): Promise<void> {
    const target = targetOf(body);
    if (!target) return sendError(response, 400, 'bad_request');
    const run = toolRuns.get(str(body.runId));
    if (!run || run.subject !== target.subject) return sendError(response, 404, 'not_found');
    run.stop.abort();
    sendJson(response, 200, { ok: true });
  }

  async function answerTool(body: Body, response: ServerResponse): Promise<void> {
    const target = targetOf(body);
    const run = toolRuns.get(str(body.runId));
    const id = body.id;
    if (!target || typeof id !== 'number') return sendError(response, 400, 'bad_request');
    // A run that ended, or another caller's: the same answer either way.
    if (!run || run.subject !== target.subject) return sendError(response, 404, 'not_found');
    const waiting = run.waiting.get(id);
    if (!waiting) return sendError(response, 404, 'not_found');
    run.waiting.delete(id);
    waiting(toolScriptAnswerOf(body.result));
    sendJson(response, 200, { ok: true });
  }

  async function handleScripts(op: string, body: Body, response: ServerResponse): Promise<void> {
    if (op === 'run') return run(body, response);
    if (op === 'tools/run') return runTools(body, response);
    if (op === 'tools/answer') return answerTool(body, response);
    if (op === 'tools/stop') return stopTools(body, response);
    return sendError(response, 404, 'unknown_operation');
  }

  return { handleScripts };
}
