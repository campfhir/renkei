import type { Json } from '../../../db.types';

/**
 * invariant: owned by the person who asked, about one code space. `step` is
 * what it is doing now; `updatedAt` moves with every write, the heartbeat a
 * reader judges a silent job by.
 */
export interface CiAssistantJobRecord {
  id: string;
  subject: string;
  spaceId: string;
  status: 'running' | 'succeeded' | 'failed';
  step: string | null;
  result: Json | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export type CiAssistantJobOutcome =
  { status: 'succeeded'; result: Json } | { status: 'failed'; error: string };

export interface CiAssistantJobStore {
  /** invariant: starts running, at `at`. */
  create(
    job: { id: string; subject: string; spaceId: string; step: string | null },
    at: Date
  ): Promise<CiAssistantJobRecord>;
  /** invariant: null when it is not theirs or does not exist. */
  find(subject: string, id: string): Promise<CiAssistantJobRecord | null>;
  /** invariant: this is its heartbeat; false when it is no longer running. */
  progress(id: string, step: string, at: Date): Promise<boolean>;
  /** invariant: false when it had ended already or does not exist. */
  finish(id: string, outcome: CiAssistantJobOutcome, at: Date): Promise<boolean>;
  /** invariant: retention deletes every job created before `before`, whatever its status. */
  pruneBefore(before: Date): Promise<number>;
}
