/**
 * Tool script runs (migration 262): a script (`execute_tools`) as it can
 * be picked up again, and what its steps kept. `spec` and a checkpoint's
 * `value` are sealed by the caller — a chat's under the chat's key, a
 * bot's as its turns are — and pass through here as they are given.
 */

export type ToolScriptRunStatus = 'running' | 'completed' | 'failed' | 'interrupted';

/** Whose script: a chat's, or one run of a bot's. */
export type ToolScriptOwner = { chatId: string } | { agentRunId: string };

export interface ToolScriptRunRecord {
  id: string;
  chatId: string | null;
  agentRunId: string | null;
  /** The call that started it (the model's tool_use id). */
  callId: string;
  status: ToolScriptRunStatus;
  /** The program and what it was asked, sealed. */
  spec: string;
  /** Its steps and how each stands, sealed; null before it named one. */
  progress: string | null;
  /** It changed something no finished step covers: not started again unasked. */
  unsafe: boolean;
  /** Times it was picked up after its process went. */
  resumes: number;
  /** When its time is up, whoever is running it. */
  deadlineAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ToolScriptCheckpoint {
  /** The step's name, with its count when the program used the name before. */
  key: string;
  name: string;
  /** What the step returned, as JSON, sealed. */
  value: string;
  /** The value's size before sealing, in bytes of JSON. */
  bytes: number;
  createdAt: Date;
}

export interface ToolScriptRunStore {
  /** A new run, `running`. */
  create(run: {
    owner: ToolScriptOwner;
    callId: string;
    spec: string;
    deadlineAt: Date;
  }): Promise<ToolScriptRunRecord>;
  find(id: string): Promise<ToolScriptRunRecord | null>;
  /** The run a call started, if it started one. */
  findByCall(owner: ToolScriptOwner, callId: string): Promise<ToolScriptRunRecord | null>;
  /** Change what is given; `resumed` counts one more pick-up. Returns the run as it then stands. */
  update(
    id: string,
    change: {
      status?: ToolScriptRunStatus;
      unsafe?: boolean;
      spec?: string;
      progress?: string;
      resumed?: true;
    }
  ): Promise<ToolScriptRunRecord | null>;
  /** Keep a step's value; the same step kept again replaces it. */
  saveCheckpoint(
    runId: string,
    checkpoint: { key: string; name: string; value: string; bytes: number }
  ): Promise<void>;
  /** What the run's steps kept, in the order they were kept (then by key). */
  listCheckpoints(runId: string): Promise<ToolScriptCheckpoint[]>;
  /** Copy one run's checkpoints to another: a new call going on from an earlier one's. */
  copyCheckpoints(fromRunId: string, toRunId: string): Promise<number>;
}
