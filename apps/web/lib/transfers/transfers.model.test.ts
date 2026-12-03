import {
  actionsFor,
  fractionMoved,
  inFlight,
  isTransferAction,
  moveFor,
  refusalFor,
  transferStatus,
} from './transfers.model';

describe('what a person may do with a transfer', () => {
  it('a moving one can be paused or cancelled', () => {
    expect(actionsFor('queued')).toEqual(['pause', 'cancel']);
    expect(actionsFor('running')).toEqual(['pause', 'cancel']);
  });

  it('a paused one can be resumed or cancelled', () => {
    expect(actionsFor('paused')).toEqual(['resume', 'cancel']);
  });

  it('a failed one can only be tried again', () => {
    expect(actionsFor('failed')).toEqual(['resume']);
  });

  it('a finished or cancelled one offers nothing', () => {
    expect(actionsFor('done')).toEqual([]);
    expect(actionsFor('cancelled')).toEqual([]);
  });

  it('a resume and a cancel tell the worker; a pause does not', () => {
    expect(moveFor('resume')).toMatchObject({ to: 'queued', requeue: true });
    expect(moveFor('pause')).toMatchObject({ to: 'paused', requeue: false });
    expect(moveFor('cancel')).toMatchObject({ to: 'cancelled', requeue: true });
  });

  it('says why a press did nothing', () => {
    expect(refusalFor('pause', 'paused')).toBe('It is not running.');
    expect(refusalFor('resume', 'running')).toBe('It is already on its way.');
    expect(refusalFor('cancel', 'failed')).toBe('It has already ended.');
    expect(refusalFor('cancel', 'done')).toBe('It has already finished.');
    expect(refusalFor('resume', 'cancelled')).toBe('It was cancelled.');
  });

  it('knows a press by its name only', () => {
    expect(isTransferAction('pause')).toBe(true);
    expect(isTransferAction('delete')).toBe(false);
    expect(isTransferAction(null)).toBe(false);
  });
});

describe('what a transfer shows', () => {
  it('reads a status it does not know as failed', () => {
    expect(transferStatus('running')).toBe('running');
    expect(transferStatus('exploded')).toBe('failed');
  });

  it('is as far along as the bytes moved, and whole once done', () => {
    expect(fractionMoved({ sizeBytes: 200, offsetBytes: 50, status: 'running' })).toBe(0.25);
    expect(fractionMoved({ sizeBytes: 200, offsetBytes: 500, status: 'running' })).toBe(1);
    expect(fractionMoved({ sizeBytes: 0, offsetBytes: 0, status: 'queued' })).toBe(0);
    expect(fractionMoved({ sizeBytes: 0, offsetBytes: 0, status: 'done' })).toBe(1);
  });

  it('is in flight only while queued or running', () => {
    expect(inFlight('queued')).toBe(true);
    expect(inFlight('running')).toBe(true);
    expect(inFlight('paused')).toBe(false);
    expect(inFlight('done')).toBe(false);
  });
});
