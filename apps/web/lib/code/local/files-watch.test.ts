import type { CodeMachineRecord } from '@renkei/db';
import { filesWatchEvents, NOTHING_SEEN } from './files-watch';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 12, minute));

function machine(overrides: Partial<CodeMachineRecord> = {}): CodeMachineRecord {
  return {
    id: 'm-1',
    spaceId: 'p-1',
    subject: 'ada',
    label: 'laptop',
    root: '/home/ada/site',
    connection: 'c-1',
    connectedAt: at(0),
    seenAt: at(10),
    sendsQueue: true,
    disconnectedAt: null,
    filesChangedAt: at(5),
    ...overrides,
  };
}

describe('watching a local space’s files', () => {
  it('says first which machine and folder, connected or not, and not that anything changed', () => {
    const first = filesWatchEvents(NOTHING_SEEN, machine(), at(9));
    expect(first.events).toEqual([
      { type: 'machine', machine: { label: 'laptop', root: '/home/ada/site', connected: true } },
    ]);
    expect(filesWatchEvents(NOTHING_SEEN, null, at(9)).events).toEqual([
      { type: 'machine', machine: null },
    ]);
  });

  it('tells each change of the folder once', () => {
    const { seen } = filesWatchEvents(NOTHING_SEEN, machine(), at(9));
    const changed = filesWatchEvents(seen, machine({ filesChangedAt: at(11) }), at(9));
    expect(changed.events).toEqual([{ type: 'changed', at: at(11).toISOString() }]);
    expect(
      filesWatchEvents(changed.seen, machine({ filesChangedAt: at(11) }), at(9)).events
    ).toEqual([]);
  });

  it('keeps the folder when the machine goes, and says it is not connected', () => {
    const { seen } = filesWatchEvents(NOTHING_SEEN, machine(), at(9));
    expect(filesWatchEvents(seen, machine({ disconnectedAt: at(12) }), at(9)).events).toEqual([
      { type: 'machine', machine: { label: 'laptop', root: '/home/ada/site', connected: false } },
    ]);
    // invariant: not seen for too long reads as gone too.
    expect(filesWatchEvents(seen, machine(), at(11)).events[0]).toMatchObject({
      machine: { connected: false },
    });
  });
});
