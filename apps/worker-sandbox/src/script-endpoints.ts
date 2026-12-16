/**
 * invariant: closed when not enabled (503 `scripts_unavailable`), like
 * every other optional family, and closed the same way, with the reason,
 * when the worker cannot isolate a run's network and the operator has not
 * opted in (features.ts, decideScriptsFor).
 *
 * why: a caller that goes away before the answer (the chat turn behind
 * the call was stopped) takes the script with it. Its process tree is
 * killed rather than left to run to its timeout unseen.
 */

import type { ServerResponse } from 'node:http';
import {
  scriptTimeoutMs,
  validateInputFileIds,
  validateScriptCode,
  type SandboxFileSummary,
} from '@renkei/connector-sandbox';
import type * as store from './store';
import { scopeOf } from './scope';
import { ScriptRunError, type ScriptRunner } from './scripts';
import { decideScriptsFor, type OrgFeaturesLookup, type SandboxCapabilities } from './features';
import type { NetworkIsolation } from './workspaces';
import { logErrorResponse } from './request-log';

export interface ScriptHandlerDeps {
  /** invariant: null when this worker has no interpreter. */
  runner: ScriptRunner | null;
  /** invariant: found at boot (features.ts). */
  capability: SandboxCapabilities['scripts'];
  /** invariant: null means a run would have this container's network. */
  networkIsolation: NetworkIsolation | null;
  /** invariant: asked per request. */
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
    // invariant: decided per request (features.ts) from the boot-time capability
    // and the organization's own two switches, closed unless both say yes.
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

  async function handleScripts(op: string, body: Body, response: ServerResponse): Promise<void> {
    if (op === 'run') return run(body, response);
    return sendError(response, 404, 'unknown_operation');
  }

  return { handleScripts };
}
