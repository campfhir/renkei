import type { TransferView } from '@/lib/transfers/transfers.model';
import {
  actionLabel,
  barPercent,
  ENDED_SHOWN_MS,
  init,
  keepsAsking,
  reducer,
  rowActions,
  shownRows,
  statusBadge,
  type TransfersAction,
} from './transfers-panel.model';

const NOW = Date.parse('2026-06-01T12:00:00Z');

function row(id: string, extra: Partial<TransferView> = {}): TransferView {
  return {
    id,
    filename: `${id}.bin`,
    sizeBytes: 1000,
    offsetBytes: 0,
    status: 'queued',
    reason: null,
    destination: `data/${id}.bin in Billing API`,
    createdAt: '2026-06-01T10:00:00.000Z',
    finishedAt: null,
    ...extra,
  };
}

const after = (rows: TransferView[], ...actions: TransfersAction[]) =>
  actions.reduce(reducer, init(rows));

describe('what the transfers list shows', () => {
  it('keeps everything unfinished, and what ended within the last day', () => {
    const state = init([
      row('moving', { status: 'running' }),
      row('paused', { status: 'paused' }),
      row('failed', { status: 'failed', finishedAt: '2026-01-01T00:00:00.000Z' }),
      row('fresh', { status: 'done', finishedAt: new Date(NOW - 60_000).toISOString() }),
      row('old', { status: 'done', finishedAt: new Date(NOW - ENDED_SHOWN_MS).toISOString() }),
      row('dropped', { status: 'cancelled', finishedAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    expect(shownRows(state, NOW).map((shown) => shown.id)).toEqual([
      'moving',
      'paused',
      'failed',
      'fresh',
    ]);
  });

  it('draws a bar for what is moving, paused or done, and none for what failed or was cancelled', () => {
    expect(barPercent(row('a', { status: 'running', offsetBytes: 250 }))).toBe(25);
    expect(barPercent(row('a', { status: 'paused', offsetBytes: 999 }))).toBe(100);
    expect(barPercent(row('a', { status: 'done', sizeBytes: 0 }))).toBe(100);
    expect(barPercent(row('a', { status: 'failed', offsetBytes: 250 }))).toBeNull();
    expect(barPercent(row('a', { status: 'cancelled' }))).toBeNull();
  });

  it('says each state in a word and a tone', () => {
    expect(statusBadge('running')).toEqual({ label: 'Moving', tone: 'blue' });
    expect(statusBadge('paused')).toEqual({ label: 'Paused', tone: 'amber' });
    expect(statusBadge('failed')).toEqual({ label: 'Failed', tone: 'red' });
    expect(statusBadge('done')).toEqual({ label: 'Done', tone: 'green' });
  });

  it('calls resuming a failed transfer trying again', () => {
    expect(actionLabel('resume', 'paused')).toBe('Resume');
    expect(actionLabel('resume', 'failed')).toBe('Try again');
    expect(actionLabel('cancel', 'running')).toBe('Cancel');
  });
});

describe('asking the server again', () => {
  it('keeps asking while anything is waiting or moving', () => {
    expect(
      keepsAsking(init([row('a', { status: 'paused' }), row('b', { status: 'running' })]))
    ).toBe(true);
    expect(keepsAsking(init([row('a')]))).toBe(true);
  });

  it('stops once everything is paused or ended', () => {
    expect(keepsAsking(init([row('a', { status: 'paused' }), row('b', { status: 'done' })]))).toBe(
      false
    );
    expect(keepsAsking(init([]))).toBe(false);
  });

  it('a fresh list replaces the rows and keeps a press that is still out', () => {
    const state = after(
      [row('a', { status: 'running' })],
      { type: 'pressed', id: 'a', action: 'pause' },
      { type: 'loaded', rows: [row('a', { status: 'running', offsetBytes: 500 })] }
    );
    expect(state.rows[0].offsetBytes).toBe(500);
    expect(state.pending).toEqual({ a: 'pause' });
  });
});

describe('a press', () => {
  it('takes the row’s buttons away until the server answers, then shows the row as it now is', () => {
    const moving = row('a', { status: 'running' });
    const pressed = after([moving], { type: 'pressed', id: 'a', action: 'pause' });
    expect(rowActions(pressed, moving)).toEqual([]);
    expect(keepsAsking(pressed)).toBe(true);

    const paused = row('a', { status: 'paused' });
    const answered = reducer(pressed, { type: 'answered', row: paused });
    expect(answered.rows).toEqual([paused]);
    expect(rowActions(answered, paused)).toEqual(['resume', 'cancel']);
  });

  it('a second press on a row with one out does nothing', () => {
    const state = after(
      [row('a', { status: 'running' })],
      { type: 'pressed', id: 'a', action: 'pause' },
      { type: 'pressed', id: 'a', action: 'cancel' }
    );
    expect(state.pending).toEqual({ a: 'pause' });
  });

  it('a refused press leaves the row as it was and says why, until dismissed or the next press', () => {
    const moving = row('a', { status: 'running' });
    const refused = after(
      [moving, row('b', { status: 'paused' })],
      { type: 'pressed', id: 'a', action: 'pause' },
      { type: 'refused', id: 'a', message: 'It has already finished.' }
    );
    expect(refused.rows[0]).toEqual(moving);
    expect(refused.refused).toEqual({ id: 'a', message: 'It has already finished.' });
    expect(rowActions(refused, moving)).toEqual(['pause', 'cancel']);

    expect(reducer(refused, { type: 'refusalDismissed' }).refused).toBeNull();
    expect(reducer(refused, { type: 'pressed', id: 'b', action: 'resume' }).refused).toBeNull();
  });
});
