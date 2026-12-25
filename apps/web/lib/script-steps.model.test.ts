import { scriptStepsOf, scriptStepsView, type ScriptStep } from './script-steps.model';

const step = (name: string, state: ScriptStep['state'], calls = 0, error?: string): ScriptStep => ({
  name,
  state,
  calls,
  ...(error ? { error } : {}),
});

describe('a tool script’s steps on its card', () => {
  it('has nothing to list for a script that names no steps', () => {
    expect(scriptStepsView(null, true)).toEqual({ rows: [], more: null, line: null });
    expect(scriptStepsView({ steps: [], unlisted: 0 }, true).line).toBeNull();
  });

  it('says the step it is in and how many are done, while it works', () => {
    const view = scriptStepsView(
      {
        steps: [step('Finding tickets', 'done', 1), step('Reading 340 tickets', 'working', 120)],
        unlisted: 0,
      },
      true
    );
    expect(view.line).toBe('Reading 340 tickets · 1 of 2 steps done');
    expect(view.rows.map((row) => row.says)).toEqual(['Done · 1 call', 'Working · 120 calls']);
  });

  it('names the latest of several steps open at once', () => {
    const view = scriptStepsView(
      { steps: [step('Board A', 'working'), step('Board B', 'working')], unlisted: 0 },
      true
    );
    expect(view.line).toBe('Board B · 0 of 2 steps done');
  });

  it('counts a step taken from an earlier run as done, and says it was not run again', () => {
    const view = scriptStepsView(
      { steps: [step('Finding tickets', 'kept'), step('Totalling', 'done', 2)], unlisted: 0 },
      false
    );
    expect(view.line).toBe('2 of 2 steps done');
    expect(view.rows[0].says).toBe('Done earlier');
  });

  it('a step left open by a script that has ended was cut off; a failed one says why', () => {
    const view = scriptStepsView(
      {
        steps: [step('Reading', 'working', 40), step('Posting', 'failed', 1, 'no such board')],
        unlisted: 0,
      },
      false
    );
    expect(view.rows).toEqual([
      { name: 'Reading', state: 'working', says: 'Not finished · 40 calls', error: null },
      { name: 'Posting', state: 'failed', says: 'Did not finish · 1 call', error: 'no such board' },
    ]);
    expect(view.line).toBe('0 of 2 steps done');
  });

  it('counts the steps it does not list', () => {
    const view = scriptStepsView({ steps: [step('One', 'done')], unlisted: 700 }, true);
    expect(view.more).toBe('and 700 more');
    expect(view.line).toBe('1 of 701 steps done');
  });

  it('reads the steps kept with a call, and takes nothing from anything else', () => {
    expect(
      scriptStepsOf([
        { name: 'Finding', state: 'done', calls: 2 },
        { name: 'Odd', state: 'paused' },
        'not a step',
        { name: 'Posting', state: 'failed', error: 'no such board' },
      ])
    ).toEqual([
      { name: 'Finding', state: 'done', calls: 2 },
      { name: 'Posting', state: 'failed', calls: 0, error: 'no such board' },
    ]);
    expect(scriptStepsOf(undefined)).toEqual([]);
  });
});
