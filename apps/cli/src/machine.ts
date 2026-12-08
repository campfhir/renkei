/**
 * Holding this machine on the line for a local code project.
 *
 * One event stream stays open to the web app for as long as the CLI runs
 * (`POST /api/code/local/projects/:id/machine`). Down it come the tool
 * calls of the person's chats in the project; each is run in the folder
 * (tools/) and its answer posted back. A `cancel` — Stop was pressed, or
 * the call's time ran out — kills what is running for that call.
 *
 * The line is expected to drop: a deploy, a laptop lid, a train tunnel.
 * It is opened again with a growing pause, and the server hands out again
 * what was not answered; a call already running here is not started
 * twice, and an answer that could not be delivered is offered again.
 */

import { hostname } from 'node:os';
import { asRecord, isString } from '@renkei/guards';
import { StreamRefused, type Api } from './api';
import { runTool, type ToolAnswer } from './tools';

export type LineState =
  | { state: 'connected'; machineId: string }
  | { state: 'reconnecting'; inMs: number; why: string }
  /** The server will not have this machine (signed out, the project gone): no retry. */
  | { state: 'refused'; status: number; why: string };

export interface MachineOptions {
  projectId: string;
  root: string;
  label?: string;
  onState?: (state: LineState) => void;
  /** A call arrived or ended: for a line in the terminal. */
  onCall?: (event: { tool: string; phase: 'started' | 'answered' | 'canceled' }) => void;
}

export interface HeldMachine {
  /** Resolves once the line is up for the first time, or was refused. */
  ready: Promise<LineState>;
  stop(): void;
}

const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 15_000;
const ANSWER_ATTEMPTS = 4;
/** Answers kept in case the server asks for one again after a dropped line. */
const ANSWERS_KEPT = 50;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

export function holdMachine(api: Api, options: MachineOptions): HeldMachine {
  const line = new AbortController();
  const running = new Map<string, AbortController>();
  const answers = new Map<string, ToolAnswer>();
  let machineId = '';

  const deliver = async (callId: string, answer: ToolAnswer): Promise<void> => {
    for (let attempt = 0; attempt < ANSWER_ATTEMPTS && !line.signal.aborted; attempt += 1) {
      const posted = await api
        .request('POST', `/api/code/local/machines/${machineId}/calls/${callId}`, answer)
        .catch(() => null);
      // Taken, or no longer wanted (stopped, timed out, already answered): either way done.
      if (posted && (posted.ok || posted.status === 404 || posted.status === 409)) {
        answers.delete(callId);
        return;
      }
      await pause(RETRY_FIRST_MS * (attempt + 1), line.signal);
    }
  };

  const take = async (callId: string, tool: string, input: Record<string, unknown>) => {
    const kept = answers.get(callId);
    if (kept) return deliver(callId, kept);
    if (running.has(callId)) return;
    const call = new AbortController();
    running.set(callId, call);
    options.onCall?.({ tool, phase: 'started' });
    const answer = await runTool(options.root, tool, input, call.signal);
    running.delete(callId);
    if (call.signal.aborted) {
      options.onCall?.({ tool, phase: 'canceled' });
      return;
    }
    answers.set(callId, answer);
    if (answers.size > ANSWERS_KEPT) {
      const [oldest] = answers.keys();
      if (oldest !== undefined) answers.delete(oldest);
    }
    options.onCall?.({ tool, phase: 'answered' });
    await deliver(callId, answer);
  };

  let announce: (state: LineState) => void = () => {};
  const ready = new Promise<LineState>((resolve) => (announce = resolve));
  const tell = (state: LineState) => {
    options.onState?.(state);
    if (state.state !== 'reconnecting') announce(state);
  };

  const hold = async () => {
    let wait = RETRY_FIRST_MS;
    while (!line.signal.aborted) {
      let why = 'the line closed';
      try {
        const events = api.stream('POST', `/api/code/local/projects/${options.projectId}/machine`, {
          body: { label: options.label ?? hostname(), root: options.root },
          signal: line.signal,
        });
        for await (const event of events) {
          const data: unknown = JSON.parse(event.data);
          const fields = asRecord(data);
          if (event.event === 'machine' && isString(fields.id)) {
            machineId = fields.id;
            wait = RETRY_FIRST_MS;
            tell({ state: 'connected', machineId });
          } else if (event.event === 'call' && isString(fields.id) && isString(fields.tool)) {
            void take(fields.id, fields.tool, asRecord(fields.input));
          } else if (event.event === 'cancel' && isString(fields.id)) {
            running.get(fields.id)?.abort();
          }
        }
      } catch (error) {
        if (line.signal.aborted) return;
        if (error instanceof StreamRefused && error.status >= 400 && error.status < 500) {
          return tell({ state: 'refused', status: error.status, why: error.message });
        }
        why = error instanceof Error ? error.message : String(error);
      }
      if (line.signal.aborted) return;
      tell({ state: 'reconnecting', inMs: wait, why });
      await pause(wait, line.signal);
      wait = Math.min(wait * 2, RETRY_MAX_MS);
    }
  };
  void hold();

  return {
    ready,
    stop() {
      line.abort();
      for (const call of running.values()) call.abort();
    },
  };
}
