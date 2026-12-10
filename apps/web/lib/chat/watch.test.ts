import { NOTHING_WATCHED, watchEvents } from './watch';
import type { QueuedSend } from './views';

const queued = (id: number, text: string): QueuedSend => ({
  id,
  kind: 'message',
  input: { text, attachments: [] },
});

describe('watching a chat', () => {
  it('says first which turn is running and what is queued, even when neither is', () => {
    const { events } = watchEvents(NOTHING_WATCHED, { turnId: null, queue: [], threadAt: null });
    expect(events).toEqual([
      { type: 'turn', turnId: null },
      { type: 'queue', queue: [] },
    ]);
  });

  it('says nothing while nothing changes', () => {
    const now = { turnId: 'turn-1', queue: [queued(1, 'next')], threadAt: 'a' };
    const { told } = watchEvents(NOTHING_WATCHED, now);
    expect(watchEvents(told, now).events).toEqual([]);
  });

  it('announces a turn that starts, the one after it, and the chat going quiet', () => {
    let told = watchEvents(NOTHING_WATCHED, { turnId: null, queue: [], threadAt: null }).told;
    const started = watchEvents(told, { turnId: 'turn-1', queue: [], threadAt: null });
    expect(started.events).toEqual([{ type: 'turn', turnId: 'turn-1' }]);
    told = started.told;
    const next = watchEvents(told, { turnId: 'turn-2', queue: [], threadAt: null });
    expect(next.events).toEqual([{ type: 'turn', turnId: 'turn-2' }]);
    expect(watchEvents(next.told, { turnId: null, queue: [], threadAt: null }).events).toEqual([
      { type: 'turn', turnId: null },
    ]);
  });

  it('sends the whole queue when a message joins it, is corrected or leaves', () => {
    let told = watchEvents(NOTHING_WATCHED, { turnId: 'turn-1', queue: [], threadAt: null }).told;
    const joined = watchEvents(told, {
      turnId: 'turn-1',
      queue: [queued(1, 'one')],
      threadAt: null,
    });
    expect(joined.events).toEqual([{ type: 'queue', queue: [queued(1, 'one')] }]);
    told = joined.told;
    const corrected = watchEvents(told, {
      turnId: 'turn-1',
      queue: [queued(1, 'one, fixed')],
      threadAt: null,
    });
    expect(corrected.events).toEqual([{ type: 'queue', queue: [queued(1, 'one, fixed')] }]);
    expect(
      watchEvents(corrected.told, { turnId: 'turn-1', queue: [], threadAt: null }).events
    ).toEqual([{ type: 'queue', queue: [] }]);
  });

  it('says the thread grew when a reply came and went between two looks', () => {
    const quiet = { turnId: null, queue: [] };
    const { told } = watchEvents(NOTHING_WATCHED, { ...quiet, threadAt: '2026-12-08T10:00:00Z' });
    expect(watchEvents(told, { ...quiet, threadAt: '2026-12-08T10:00:00Z' }).events).toEqual([]);
    expect(watchEvents(told, { ...quiet, threadAt: '2026-12-08T10:00:07Z' }).events).toEqual([
      { type: 'thread' },
    ]);
  });

  it('tells a local chat’s watcher when its machine comes and goes, and no other chat at all', () => {
    const mac = { label: 'mac', root: '/work', sendsQueue: true };
    const first = watchEvents(NOTHING_WATCHED, {
      turnId: null,
      queue: [],
      threadAt: null,
      machine: null,
    });
    expect(first.events).toContainEqual({ type: 'machine', machine: null });
    const back = watchEvents(first.told, { turnId: null, queue: [], threadAt: null, machine: mac });
    expect(back.events).toEqual([{ type: 'machine', machine: mac }]);
    expect(
      watchEvents(back.told, { turnId: null, queue: [], threadAt: null, machine: mac }).events
    ).toEqual([]);
    expect(
      watchEvents(NOTHING_WATCHED, { turnId: null, queue: [], threadAt: null }).events.map(
        (event) => event.type
      )
    ).not.toContain('machine');
  });
});
