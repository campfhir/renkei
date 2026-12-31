import {
  canSave,
  initTeamNotes,
  refusalWords,
  requestBody,
  roomLeft,
  teamNotesReducer,
  type TeamNotesAction,
} from './team-notes-form.model';

const run = (actions: TeamNotesAction[], notes = '') =>
  actions.reduce(teamNotesReducer, initTeamNotes(notes));

describe('notes on your teams', () => {
  it('Save is off until the notes differ from what is kept, and while one is on its way', () => {
    expect(canSave(run([], 'I cover payroll.'), 2000)).toBe(false);
    const typed = run(
      [{ type: 'typed', text: 'I cover payroll, not billing.' }],
      'I cover payroll.'
    );
    expect(canSave(typed, 2000)).toBe(true);
    expect(requestBody(typed)).toEqual({ markdown: 'I cover payroll, not billing.' });
    expect(canSave(teamNotesReducer(typed, { type: 'sent' }), 2000)).toBe(false);
    // Only spaces around it is no change.
    expect(
      canSave(run([{ type: 'typed', text: ' I cover payroll. ' }], 'I cover payroll.'), 2000)
    ).toBe(false);
  });

  it('clearing the notes is a change to save', () => {
    expect(canSave(run([{ type: 'typed', text: '' }], 'I cover payroll.'), 2000)).toBe(true);
  });

  it('notes over the limit are counted in red and not saved', () => {
    const over = run([{ type: 'typed', text: 'x'.repeat(2001) }]);
    expect(roomLeft(over, 2000)).toEqual({ label: '2,001 / 2,000', over: true });
    expect(canSave(over, 2000)).toBe(false);
  });

  it('a save keeps what the server kept; what was typed meanwhile stays in the box', () => {
    const state = run([
      { type: 'typed', text: 'One.' },
      { type: 'sent' },
      { type: 'typed', text: 'One. Two.' },
      { type: 'stored', markdown: 'One.' },
    ]);
    expect(state).toMatchObject({ text: 'One. Two.', saved: 'One.', status: 'saved' });
    expect(canSave(state, 2000)).toBe(true);
  });

  it('a refused save keeps the notes and says why', () => {
    const state = run([
      { type: 'typed', text: 'One.' },
      { type: 'sent' },
      { type: 'failed', problem: refusalWords({ error: 'It could not be encrypted.' }) },
    ]);
    expect(state).toMatchObject({ text: 'One.', problem: 'It could not be encrypted.' });
    expect(refusalWords(null)).toBe('Could not save.');
  });
});
