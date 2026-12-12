/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * What must hold, independent of the caller (route or MCP tool): a run
 * that already finished refuses; a queued run is canceled outright, its
 * queued job dropped; otherwise the flag is a one-way claim, not a
 * repeatable write, and only a waiting run gets woken — a running one
 * already has its own executor watching for the flag (engine.ts).
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { QueueProducer } from '@renkei/queue';
import { requestRunCancellation } from './run-cancellation';

const AGENT = '00000000-0000-4000-8000-000000000a01';
const RUN = '00000000-0000-4000-8000-000000000b01';
const db = useTestDataStore();

const input = {
  agentId: AGENT,
  runId: RUN,
  ownerSubject: 'alice',
  canceledBySubject: 'alice',
};

async function seedRun(status: string, extra: Record<string, unknown> = {}) {
  await db.seed({
    agents: [{ id: AGENT, owner_subject: 'alice', name: 'Sweep' }],
    agent_runs: [
      {
        id: RUN,
        agent_id: AGENT,
        owner_subject: 'alice',
        trigger_kind: 'manual',
        status,
        trigger_id: null,
        triggered_by_subject: null,
        parent_run_id: null,
        lineage: [],
        depth: 0,
        definition_snapshot: null,
        legacy_steps_snapshot: null,
        initial_state: null,
        llm_model_id: null,
        current_step_id: null,
        error: null,
        error_kind: null,
        active_ms: '0',
        started_at: null,
        finished_at: null,
        waiting_until: null,
        cancel_requested_at: null,
        cancel_requested_by: null,
        resume_count: 0,
        resume_failure: null,
        resume_guidance: null,
        resume_step_id: null,
        resumed_at: null,
        resumed_by: null,
        created_at: new Date(),
        updated_at: new Date(),
        ...extra,
      },
    ],
  });
}

/** The run as the store reads it back: its status, cancel request and finish. */
async function storedRun() {
  const runs = getDataStore().agentRuns;
  const state = await runs.findCancelState(RUN);
  const detail = await runs.findDetail({
    agentId: AGENT,
    runId: RUN,
    ownerSubject: 'alice',
    audience: 'owner',
  });
  return state && { ...state, finishedAt: detail?.finishedAt ?? null };
}

describe('requestRunCancellation', () => {
  it('reports not-found for a run that is not this owner’s', async () => {
    await seedRun('queued');
    const result = await requestRunCancellation(
      { enqueue: async () => ({ ok: true }) } as unknown as QueueProducer,
      { ...input, ownerSubject: 'mallory' }
    );
    expect(result).toEqual({ outcome: 'not-found' });
  });

  it('refuses a run that already reached a terminal status', async () => {
    await seedRun('succeeded');
    const enqueue = jest.fn();
    const result = await requestRunCancellation({ enqueue } as unknown as QueueProducer, input);
    expect(result).toEqual({ outcome: 'already-final', status: 'succeeded' });
    expect(enqueue).not.toHaveBeenCalled();
    expect((await storedRun())?.cancelRequestedAt).toBeNull();
  });

  it('cancels a queued run outright — it has not started — and drops its queued job', async () => {
    await seedRun('queued');
    await db.store.queues.enqueue('agent_jobs', {
      source: `agents:${AGENT}`,
      type: 'run',
      payload: { runId: RUN },
      orderingKey: `agent:${AGENT}`,
    });
    const enqueue = jest.fn(async () => ({ ok: true }));
    const result = await requestRunCancellation({ enqueue } as unknown as QueueProducer, input);
    expect(result).toEqual({ outcome: 'canceled' });
    // Who asked is not read back by any store method; that the request was
    // recorded is.
    const run = await storedRun();
    expect(run?.status).toBe('canceled');
    expect(run?.cancelRequestedAt).toBeInstanceOf(Date);
    expect(run?.finishedAt).toBeInstanceOf(Date);
    // Nothing waits behind the agent's queue for it any more: no wake, no job.
    expect(enqueue).not.toHaveBeenCalled();
    expect(await db.store.queues.hasLiveAgentRunJob(RUN)).toBe(false);
  });

  it('claims a waiting run and wakes a worker for it too', async () => {
    await seedRun('waiting');
    const enqueue = jest.fn(async () => ({ ok: true }));
    const result = await requestRunCancellation({ enqueue } as unknown as QueueProducer, input);
    expect(result).toEqual({ outcome: 'canceling' });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('claims a running run WITHOUT enqueuing — its own executor is already watching', async () => {
    await seedRun('running');
    const enqueue = jest.fn();
    const result = await requestRunCancellation({ enqueue } as unknown as QueueProducer, input);
    expect(result).toEqual({ outcome: 'canceling' });
    expect(enqueue).not.toHaveBeenCalled();
    expect((await storedRun())?.cancelRequestedAt).toBeInstanceOf(Date);
  });

  it('a lost claim (already requested) is still "canceling", not an error', async () => {
    await seedRun('waiting', {
      cancel_requested_at: '2026-01-01T00:00:00.000Z',
      cancel_requested_by: 'bob',
    });
    const enqueue = jest.fn();
    const result = await requestRunCancellation({ enqueue } as unknown as QueueProducer, input);
    expect(result).toEqual({ outcome: 'canceling' });
    expect(enqueue).not.toHaveBeenCalled();
    // Bob's earlier request stands: its time is unchanged (who asked is not
    // read back by any store method).
    expect((await storedRun())?.cancelRequestedAt).toEqual(new Date('2026-01-01T00:00:00.000Z'));
  });
});
