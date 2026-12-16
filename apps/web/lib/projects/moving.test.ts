import { canMoveFiles, moveLabel, moveOf, startsAgain, toStart, type FileMove } from './moving';

const transfer = (status: string, offsetBytes = 0, reason: string | null = null) => ({
  status,
  reason,
  offsetBytes,
  sizeBytes: 200,
});

describe('a project’s file on its way to SharePoint', () => {
  it('waits until a move has been started for it', () => {
    expect(moveOf(null)).toEqual({ state: 'waiting', reason: null, percent: 0 });
    expect(moveLabel(moveOf(null))).toBe('Waiting to move to SharePoint');
  });

  it('shows how far it has got while it moves', () => {
    expect(moveOf(transfer('queued'))).toEqual({ state: 'moving', reason: null, percent: 0 });
    expect(moveOf(transfer('running', 81))).toEqual({ state: 'moving', reason: null, percent: 40 });
    expect(moveLabel(moveOf(transfer('running', 81)))).toBe('Moving to SharePoint · 40%');
    // why: an empty file has no part to be through.
    expect(moveOf({ ...transfer('running'), sizeBytes: 0 }).percent).toBe(0);
  });

  it('says why it paused, and keeps what has arrived', () => {
    const paused = moveOf(transfer('paused', 100, 'Sign in again, then resume it.'));
    expect(paused).toEqual({
      state: 'paused',
      reason: 'Sign in again, then resume it.',
      percent: 50,
    });
    expect(moveLabel(paused)).toBe('Move paused: Sign in again, then resume it.');
  });

  it('says why it did not move', () => {
    expect(moveLabel(moveOf(transfer('failed', 0, 'The drive has no room for it.')))).toBe(
      'Not moved: The drive has no room for it.'
    );
    expect(moveLabel(moveOf(transfer('cancelled')))).toBe('Not moved: The move was cancelled.');
    // why: copied, yet still on the project as a library file: the copy was not whole.
    expect(moveOf(transfer('done', 200))).toEqual({
      state: 'failed',
      reason: 'SharePoint did not keep the whole file.',
      percent: 0,
    });
    expect(moveLabel({ state: 'failed', reason: null, percent: 0 })).toBe('Not moved');
  });

  it('is started again when nothing is carrying it', () => {
    const states: FileMove[] = [
      moveOf(null),
      moveOf(transfer('running')),
      moveOf(transfer('paused')),
      moveOf(transfer('failed')),
    ];
    expect(states.map(startsAgain)).toEqual([true, false, false, true]);
    // why: a paused one is picked up too, by being resumed; a file in SharePoint has no move.
    expect(toStart([...states, null])).toBe(3);
    expect(toStart([moveOf(transfer('running')), null])).toBe(0);
  });

  it('is moved by the project manager', () => {
    expect(canMoveFiles('manager')).toBe(true);
    expect(canMoveFiles('product_owner')).toBe(false);
    expect(canMoveFiles('contributor')).toBe(false);
  });
});
