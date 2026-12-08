/**
 * Running a command on the person's machine: the project's own commands,
 * in the project folder, as the person, in their own shell.
 *
 * Nothing confines it to the folder. That is what makes it useful — the
 * project's toolchain, its logins, its git — and why the server may ask
 * the person first (the high-risk list). What is promised here is only
 * that it ends: at its own time limit, or when the turn gives the call up
 * (Stop), the whole process tree is killed.
 */

import { spawn } from 'node:child_process';
import { clip, type ToolAnswer } from './result';

export const RUN_DEFAULT_TIMEOUT_MS = 120_000;
export const RUN_MAX_TIMEOUT_MS = 600_000;
export const RUN_OUTPUT_DEFAULT_CHARS = 30_000;
/** What is kept of each stream while the command runs; the answer is clipped further. */
const STREAM_BUFFER_CHARS = 2_000_000;

export interface Ran {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  stopped: boolean;
  truncated: boolean;
  durationMs: number;
  timeoutMs: number;
}

function shell(command: string): { file: string; args: string[] } {
  return process.platform === 'win32'
    ? { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', command] }
    : { file: process.env.SHELL ?? '/bin/sh', args: ['-c', command] };
}

/** Run a program to its end, its time limit or a Stop, keeping both streams. */
export function runProcess(
  file: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; signal?: AbortSignal }
): Promise<Ran> {
  return new Promise((resolve) => {
    const started = Date.now();
    // A group of its own, so that what the command started dies with it.
    const child = spawn(file, args, {
      cwd: options.cwd,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let stopped = false;
    const keep = (current: string, chunk: string) => {
      if (current.length + chunk.length <= STREAM_BUFFER_CHARS) return current + chunk;
      truncated = true;
      return current + chunk.slice(0, STREAM_BUFFER_CHARS - current.length);
    };
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout = keep(stdout, chunk)));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = keep(stderr, chunk)));

    const kill = () => {
      if (child.pid === undefined) return;
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
        } else {
          process.kill(-child.pid, 'SIGKILL');
        }
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    const stop = () => {
      stopped = true;
      kill();
    };
    if (options.signal?.aborted) stop();
    options.signal?.addEventListener('abort', stop, { once: true });

    const finish = (exitCode: number | null, signal: string | null) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', stop);
      resolve({
        exitCode,
        signal,
        stdout,
        stderr,
        timedOut,
        stopped,
        truncated,
        durationMs: Date.now() - started,
        timeoutMs: options.timeoutMs,
      });
    };
    child.on('error', (error) => {
      stderr = keep(stderr, error.message);
      finish(null, null);
    });
    child.on('close', finish);
  });
}

/** How a command's answer reads to the model: the verdict first, then both streams. */
export function renderRun(ran: Ran, maxChars: number): ToolAnswer {
  const head = ran.stopped
    ? 'STOPPED — the person stopped the turn and the command was killed; it did not finish'
    : ran.timedOut
      ? `TIMED OUT after ${Math.round(ran.timeoutMs / 1000)}s — the process tree was killed`
      : ran.exitCode === null
        ? `killed by ${ran.signal ?? 'a signal'}`
        : `exit ${ran.exitCode}`;
  const stdout = clip(ran.stdout.replace(/\s+$/, ''), Math.floor(maxChars * 0.7));
  const stderr = clip(ran.stderr.replace(/\s+$/, ''), Math.max(200, maxChars - stdout.length));
  const parts = [`${head} (${(ran.durationMs / 1000).toFixed(1)}s)`];
  if (ran.truncated) parts.push('[output exceeded the buffer and was cut]');
  parts.push(`--- stdout ---\n${stdout || '(none)'}`);
  parts.push(`--- stderr ---\n${stderr || '(none)'}`);
  return {
    text: parts.join('\n'),
    isError: ran.exitCode !== 0 || ran.timedOut || ran.stopped,
  };
}

export async function runCommand(
  root: string,
  input: { command: string; timeoutSeconds?: number; maxChars?: number },
  signal?: AbortSignal
): Promise<ToolAnswer> {
  const { file, args } = shell(input.command);
  const timeoutMs = Math.min(
    input.timeoutSeconds ? input.timeoutSeconds * 1000 : RUN_DEFAULT_TIMEOUT_MS,
    RUN_MAX_TIMEOUT_MS
  );
  const ran = await runProcess(file, args, { cwd: root, timeoutMs, ...(signal ? { signal } : {}) });
  return renderRun(ran, input.maxChars ?? RUN_OUTPUT_DEFAULT_CHARS);
}
