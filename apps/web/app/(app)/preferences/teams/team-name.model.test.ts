import {
  canSave,
  initTeamName,
  isNew,
  nameRequest,
  teamNameReducer,
  type TeamNameAction,
} from './team-name.model';

const run = (actions: TeamNameAction[], saved = '') =>
  actions.reduce(teamNameReducer, initTeamName(saved));

describe('a team’s name in its header', () => {
  it('a new team opens in the box, and is saved once it has a name', () => {
    const fresh = run([]);
    expect(fresh.editing).toBe(true);
    expect(isNew(fresh)).toBe(true);
    expect(canSave(fresh)).toBe(false);
    expect(canSave(run([{ type: 'typed', text: '   ' }]))).toBe(false);
    const named = run([{ type: 'typed', text: '  Payroll ' }]);
    expect(canSave(named)).toBe(true);
    expect(nameRequest(named)).toEqual({ name: 'Payroll' });
    expect(canSave(run([{ type: 'typed', text: 'x'.repeat(61) }]))).toBe(false);
  });

  it('a team that has a name shows it; Rename opens the box over it', () => {
    const shown = run([], 'Finance');
    expect(shown.editing).toBe(false);
    const opened = run([{ type: 'opened' }], 'Finance');
    expect(opened).toMatchObject({ editing: true, text: 'Finance' });
    // The same name is nothing to save.
    expect(canSave(opened)).toBe(false);
    expect(canSave(teamNameReducer(opened, { type: 'typed', text: 'Finance ops' }))).toBe(true);
  });

  it('saved, the box closes on the new name', () => {
    const state = run(
      [
        { type: 'opened' },
        { type: 'typed', text: 'Finance ops' },
        { type: 'sent' },
        { type: 'stored', name: 'Finance ops' },
      ],
      'Finance'
    );
    expect(state).toEqual({
      saved: 'Finance ops',
      text: 'Finance ops',
      editing: false,
      busy: false,
      problem: null,
    });
  });

  it('a refused name keeps the box open with what was typed, and says why', () => {
    const state = run([
      { type: 'typed', text: 'Finance' },
      { type: 'sent' },
      { type: 'failed', problem: 'There is already a team of that name.' },
    ]);
    expect(state).toMatchObject({
      editing: true,
      text: 'Finance',
      busy: false,
      problem: 'There is already a team of that name.',
    });
    expect(canSave(state)).toBe(true);
  });

  it('Cancel puts a rename back; a team not made yet keeps its box', () => {
    expect(
      run([{ type: 'opened' }, { type: 'typed', text: 'Other' }, { type: 'cancelled' }], 'Finance')
    ).toMatchObject({ editing: false, text: 'Finance' });
    expect(run([{ type: 'typed', text: 'Other' }, { type: 'cancelled' }])).toMatchObject({
      editing: true,
      text: '',
    });
  });
});
