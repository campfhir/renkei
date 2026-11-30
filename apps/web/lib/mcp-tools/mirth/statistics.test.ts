/**
 * Mirth's channel statistics as the table a chart is drawn from.
 */

import { statisticsTable } from './statistics';

const NAMES = new Map([
  ['c1', 'ADT inbound'],
  ['c2', 'Lab results'],
]);

const ENTRIES = [
  { channelId: 'c1', received: 120, filtered: 2, queued: 0, sent: 118, error: 0 },
  { channelId: 'c2', received: '900', filtered: 0, queued: 14, sent: 880, error: 6 },
  { channelId: 'c3', received: 5, sent: 5 },
  'not a record',
];

describe('channel statistics as a table', () => {
  it('names each channel, with a column per count asked for, the busiest first', () => {
    expect(statisticsTable(ENTRIES, NAMES, ['received', 'error'], { top: 15 })).toEqual({
      columns: ['Channel', 'Received', 'Errored'],
      rows: [
        ['Lab results', 900, 6],
        ['ADT inbound', 120, 0],
        // No name on record: its id; a count Mirth left out is zero.
        ['c3', 5, 0],
      ],
      total: 3,
      cut: false,
    });
  });

  it('keeps the top channels by the first count, and says some were left out', () => {
    const table = statisticsTable(ENTRIES, NAMES, ['queued'], { top: 1 });
    expect(table.rows).toEqual([['Lab results', 14]]);
    expect(table).toMatchObject({ total: 3, cut: true });
  });
});
