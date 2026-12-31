import {
  canCreate,
  canSavePrompt,
  createRequest,
  initTeams,
  memberCount,
  nothingYet,
  promptRequest,
  refusalWords,
  teamsReducer,
  type TeamsAction,
} from './teams-screen.model';

const start = (prompt: string | null = null) =>
  initTeams({
    teams: [{ id: 't-fin', name: 'Finance', members: 3, role: 'leader' }],
    invitations: [{ id: 't-des', name: 'Design', members: 2, invitedBy: 'Ada Lovelace' }],
    others: [],
    prompt,
  });
const run = (actions: TeamsAction[], from = start()) => actions.reduce(teamsReducer, from);

describe('Teams', () => {
  it('an accepted invitation becomes one of your teams, in order, counting you', () => {
    const state = run([
      { type: 'answerSent', teamId: 't-des' },
      { type: 'answered', teamId: 't-des', accept: true },
    ]);
    expect(state.invitations).toEqual([]);
    expect(state.teams.map((team) => [team.name, team.members, team.role])).toEqual([
      ['Design', 3, 'member'],
      ['Finance', 3, 'leader'],
    ]);
    expect(state.answering).toBeNull();
  });

  it('a declined invitation just goes', () => {
    const state = run([{ type: 'answered', teamId: 't-des', accept: false }]);
    expect(state.invitations).toEqual([]);
    expect(state.teams).toHaveLength(1);
  });

  it('an answer that did not go through leaves the invitation and says why', () => {
    const state = run([
      { type: 'answerSent', teamId: 't-des' },
      {
        type: 'answerFailed',
        problem: refusalWords({ error: 'You have not been asked to join.' }),
      },
    ]);
    expect(state.invitations).toHaveLength(1);
    expect(state.problem).toBe('You have not been asked to join.');
  });

  it('Create is off until the team has a name, and sends it trimmed', () => {
    const opened = run([{ type: 'newOpened' }]);
    expect(canCreate(opened)).toBe(false);
    expect(canCreate(run([{ type: 'typed', text: '   ' }], opened))).toBe(false);
    const named = run([{ type: 'typed', text: '  Payroll ' }], opened);
    expect(canCreate(named)).toBe(true);
    expect(createRequest(named)).toEqual({ name: 'Payroll' });
    expect(canCreate(run([{ type: 'typed', text: 'x'.repeat(61) }], opened))).toBe(false);
  });

  it('a refused name keeps the dialog open with what was typed', () => {
    const state = run([
      { type: 'newOpened' },
      { type: 'typed', text: 'Finance' },
      { type: 'dialogSent' },
      { type: 'dialogFailed', problem: 'There is already a team of that name.' },
    ]);
    expect(state.dialog).toMatchObject({
      kind: 'new',
      name: 'Finance',
      busy: false,
      problem: 'There is already a team of that name.',
    });
    expect(canCreate(state)).toBe(true);
  });

  it('the organization’s wording is an administrator’s: nobody else opens it', () => {
    expect(run([{ type: 'promptOpened' }]).dialog).toBeNull();
    const admin = run([{ type: 'promptOpened' }], start('Keep it to five lines.'));
    expect(admin.dialog).toMatchObject({ kind: 'prompt', text: 'Keep it to five lines.' });
  });

  it('Save is for a changed wording; an emptied box goes back to the built-in one', () => {
    const opened = run([{ type: 'promptOpened' }], start('Keep it to five lines.'));
    expect(canSavePrompt(opened)).toBe(false);
    const emptied = run([{ type: 'typed', text: '' }], opened);
    expect(canSavePrompt(emptied)).toBe(true);
    expect(promptRequest(emptied)).toEqual({ teamContextPrompt: '' });
    const stored = run([{ type: 'promptStored', prompt: '' }], emptied);
    expect(stored).toMatchObject({ prompt: '', dialog: null });
  });

  it('says how many are in, and when there is nothing to list', () => {
    expect([memberCount(1), memberCount(4)]).toEqual(['1 member', '4 members']);
    expect(nothingYet(start())).toBe(false);
    expect(nothingYet(initTeams({ teams: [], invitations: [], others: [], prompt: null }))).toBe(
      true
    );
  });
});
