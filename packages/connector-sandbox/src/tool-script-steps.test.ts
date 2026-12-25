/**
 * A program's steps, as its caller tallies them: what a report and a card
 * say of each, and whether starting the program again could repeat a
 * change.
 */

import {
  emptyTally,
  scriptReport,
  scriptUnsafeToRepeat,
  stepsKept,
  tallyCall,
  tallyStep,
} from './tool-script-report';

const OK = { text: 'ok', data: null, isError: false };
const ENDED = {
  exitCode: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  interrupted: false,
  truncated: false,
  timeoutMs: 1000,
};

const step = (name: string, state: 'working' | 'done' | 'failed' | 'kept', more = {}) => ({
  key: name,
  name,
  state,
  ...more,
});

const call = (id: number, more: { step?: string; acted?: boolean } = {}) => ({
  id,
  tool: 'jira_add_comment',
  args: {},
  answer: OK,
  refused: false,
  durationMs: 1,
  ...more,
});

describe('a program’s steps', () => {
  it('are listed once each, in the order they started, as each ended up', () => {
    const tally = emptyTally();
    tallyStep(tally, step('Finding', 'working'));
    tallyCall(tally, call(0, { step: 'Finding' }));
    tallyStep(tally, step('Finding', 'done'));
    tallyStep(tally, step('Reading', 'working'));
    tallyStep(tally, step('Reading', 'failed', { error: 'no such\n board' }));
    expect(tally.steps).toEqual([
      { key: 'Finding', name: 'Finding', state: 'done', calls: 1 },
      { key: 'Reading', name: 'Reading', state: 'failed', calls: 0, error: 'no such board' },
    ]);
    expect(stepsKept(tally)).toBe(1);
    const report = scriptReport(ENDED, tally, 'To go on, pass resume.');
    expect(report).toContain('Steps (1 of 2 finished):');
    expect(report).toContain('To go on, pass resume.');
  });

  it('a step whose value could not be kept finished, but would run again', () => {
    const tally = emptyTally();
    tallyStep(tally, step('Big', 'working'));
    tallyStep(tally, step('Big', 'done', { unsaved: true }));
    tallyStep(tally, step('Earlier', 'kept'));
    expect(stepsKept(tally)).toBe(1);
  });
});

describe('whether starting a program again could repeat a change', () => {
  it('cannot when it only read, or changed things inside steps that finished and were kept', () => {
    const tally = emptyTally();
    tallyCall(tally, call(0));
    tallyStep(tally, step('Posting', 'working'));
    tallyCall(tally, call(1, { step: 'Posting', acted: true }));
    tallyStep(tally, step('Posting', 'done'));
    expect(scriptUnsafeToRepeat(tally)).toBe(false);
  });

  it('can when a change was made outside every step', () => {
    const tally = emptyTally();
    tallyCall(tally, call(0, { acted: true }));
    expect(scriptUnsafeToRepeat(tally)).toBe(true);
  });

  it('can when the step that made it has not finished, failed, or was not kept', () => {
    for (const ending of [
      null,
      step('Posting', 'failed'),
      step('Posting', 'done', { unsaved: true }),
    ]) {
      const tally = emptyTally();
      tallyStep(tally, step('Posting', 'working'));
      tallyCall(tally, call(0, { step: 'Posting', acted: true }));
      if (ending) tallyStep(tally, ending);
      expect(scriptUnsafeToRepeat(tally)).toBe(true);
    }
  });
});
