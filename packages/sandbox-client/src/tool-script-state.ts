/**
 * A tool script as it can be picked up again (migration 262): what a
 * chat's `execute_tools` and a bot's both keep while a program runs, so
 * a process that goes away does not take hours of work with it.
 *
 * A program names its own checkpoints (`run.step(name, fn)`,
 * @renkei/connector-sandbox's harness). Each finished step's value is
 * kept here as it ends, sealed by whoever runs the script; the same
 * program started again is handed those values (`saved`) and runs only
 * what is left. Nothing obliges a program to name steps: one that names
 * none is simply run from its start.
 *
 * What is kept is bounded (`maxSavedBytes` over a run): a
 * step past it still runs and is still told of, and would run again.
 * Keeping is best effort throughout — a value that cannot be sealed or
 * written is a step not kept, never a script that fails.
 */

import { getDataStore, type ToolScriptOwner, type ToolScriptRunStatus } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import type { WireToolScriptStep } from './index';

/** How the script's content is sealed at rest: a chat's key, or a bot owner's. */
export interface ScriptSeal {
  /** Null when it cannot be sealed: the content is then not kept. */
  seal(text: string): Promise<string | null>;
  /** Null when it will not open. */
  open(stored: string): Promise<string | null>;
}

/** Times a run is picked up after its process went, before it is left as interrupted. */
export const TOOL_SCRIPT_MAX_RESUMES = 3;

export interface ScriptRunHandle {
  id: string;
  /** Times this run was picked up before now. */
  resumes: number;
  /** When its time is up, counted from its first start. */
  deadlineAt: Date;
  /** What its finished steps kept, by step key. */
  saved: Record<string, unknown>;
  /** Keep a finished step's value. False when it was not kept: it would run again. */
  keep(step: WireToolScriptStep): Promise<boolean>;
  /** Its steps and how each stands, for whoever is watching; sealed, and best effort. */
  tell(progress: unknown): Promise<void>;
  /** Say whether starting again could repeat a change; written only when it differs. */
  markUnsafe(unsafe: boolean): Promise<void>;
  finish(status: Exclude<ToolScriptRunStatus, 'running'>): Promise<void>;
}

/** The program and what it was asked, as it was kept; null when it will not open. */
export async function readScriptSpec(
  stored: string,
  seal: ScriptSeal
): Promise<Record<string, unknown> | null> {
  const text = await seal.open(stored).catch(() => null);
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function savedOf(
  runId: string,
  seal: ScriptSeal
): Promise<{ saved: Record<string, unknown>; bytes: number }> {
  const saved: Record<string, unknown> = {};
  let bytes = 0;
  for (const kept of await getDataStore().toolScriptRuns.listCheckpoints(runId)) {
    const text = await seal.open(kept.value).catch(() => null);
    if (text === null) continue;
    try {
      saved[kept.key] = JSON.parse(text);
      bytes += kept.bytes;
    } catch {
      // A value that no longer reads is a step that runs again.
    }
  }
  return { saved, bytes };
}

/**
 * The run a call keeps its state in. The same call again (a redelivered
 * bot run, a script picked up after a restart) is the same run, with its
 * steps; a new call that goes on from an earlier one (`continueFrom`)
 * starts with a copy of that one's. Null when nothing can be kept: the
 * script still runs, from its start, and its steps are not remembered.
 */
export async function openScriptRun(input: {
  owner: ToolScriptOwner;
  callId: string;
  spec: Record<string, unknown>;
  deadlineAt: Date;
  seal: ScriptSeal;
  /** Everything the run may keep, in bytes of JSON (TOOL_SCRIPT_MAX_SAVED_BYTES). */
  maxSavedBytes: number;
  continueFrom?: string | null;
}): Promise<ScriptRunHandle | null> {
  try {
    const runs = getDataStore().toolScriptRuns;
    let run = await runs.findByCall(input.owner, input.callId);
    if (run) {
      run = (await runs.update(run.id, { status: 'running', resumed: true })) ?? run;
    } else {
      const spec = await input.seal.seal(JSON.stringify(input.spec));
      if (spec === null) return null;
      run = await runs.create({
        owner: input.owner,
        callId: input.callId,
        spec,
        deadlineAt: input.deadlineAt,
      });
      if (input.continueFrom) await runs.copyCheckpoints(input.continueFrom, run.id);
    }
    const { id } = run;
    const { saved, bytes } = await savedOf(id, input.seal);
    let keptBytes = bytes;
    let unsafe = run.unsafe;
    return {
      id,
      resumes: run.resumes,
      deadlineAt: run.deadlineAt,
      saved,
      async keep(step) {
        if (step.state !== 'done' || step.unsaved) return false;
        const json = JSON.stringify(step.value ?? null);
        const size = Buffer.byteLength(json);
        if (keptBytes + size > input.maxSavedBytes) return false;
        try {
          const value = await input.seal.seal(json);
          if (value === null) return false;
          await runs.saveCheckpoint(id, { key: step.key, name: step.name, value, bytes: size });
          keptBytes += size;
          return true;
        } catch {
          return false;
        }
      },
      async tell(progress) {
        try {
          const sealed = await input.seal.seal(JSON.stringify(progress));
          if (sealed !== null) await runs.update(id, { progress: sealed });
        } catch {
          // The next one says it again.
        }
      },
      async markUnsafe(now) {
        if (now === unsafe) return;
        unsafe = now;
        await runs.update(id, { unsafe: now }).catch(() => null);
      },
      async finish(status) {
        await runs.update(id, { status }).catch(() => null);
      },
    };
  } catch {
    return null;
  }
}
