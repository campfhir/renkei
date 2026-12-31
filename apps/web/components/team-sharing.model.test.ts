import {
  canShare,
  hidden,
  initialTeamSharing,
  loadedFrom,
  offeredTeams,
  shareAbility,
  shareRequest,
  teamSharingReducer,
  type TeamSharingAction,
} from './team-sharing.model';

const finance = { id: 't-fin', name: 'Finance', members: 4 };
const design = { id: 't-des', name: 'Design', members: 1 };
const shared = { teamId: 't-fin', teamName: 'Finance', members: 4, access: 'editor' };
const run = (actions: TeamSharingAction[]) =>
  actions.reduce(teamSharingReducer, initialTeamSharing);

describe('sharing with a team', () => {
  it('offers the person’s teams, less the ones that already have it', () => {
    const state = run([{ type: 'loaded', shares: [shared], teams: [finance, design] }]);
    expect(offeredTeams(state)).toEqual([design]);
  });

  it('someone on no team is shown nothing of it', () => {
    expect(hidden(initialTeamSharing)).toBe(false);
    expect(hidden(run([{ type: 'loaded', shares: [], teams: [] }]))).toBe(true);
    expect(hidden(run([{ type: 'loaded', shares: [], teams: [finance] }]))).toBe(false);
  });

  it('Share is off until a team is chosen, and while one is on its way', () => {
    const loaded = run([{ type: 'loaded', shares: [], teams: [finance] }]);
    expect(canShare(loaded)).toBe(false);
    const chosen = teamSharingReducer(loaded, { type: 'chosen', teamId: 't-fin' });
    expect(canShare(chosen)).toBe(true);
    expect(canShare(teamSharingReducer(chosen, { type: 'sent' }))).toBe(false);
  });

  it('a space is shared to view or edit; a chat only to read; a bot on the server’s careful terms', () => {
    const state = run([
      { type: 'loaded', shares: [], teams: [finance] },
      { type: 'chosen', teamId: 't-fin' },
      { type: 'roleChanged', role: 'editor' },
    ]);
    expect(shareRequest('space', 's1', state)).toEqual({
      kind: 'space',
      resourceId: 's1',
      access: 'editor',
    });
    expect(shareRequest('chat', 'c1', state)).toEqual({
      kind: 'chat',
      resourceId: 'c1',
      access: 'viewer',
    });
    expect(shareRequest('agent', 'a1', state)).toEqual({ kind: 'agent', resourceId: 'a1' });
  });

  it('after a share the list is reloaded and the choice is spent', () => {
    const state = run([
      { type: 'loaded', shares: [], teams: [finance] },
      { type: 'chosen', teamId: 't-fin' },
      { type: 'sent' },
      { type: 'loaded', shares: [shared], teams: [finance] },
    ]);
    expect(state).toMatchObject({ chosen: '', busy: false, shares: [shared] });
    expect(offeredTeams(state)).toEqual([]);
  });

  it('a refusal keeps the choice and says why', () => {
    const state = run([
      { type: 'loaded', shares: [], teams: [finance] },
      { type: 'chosen', teamId: 't-fin' },
      { type: 'sent' },
      { type: 'failed', problem: 'You can share with a team you are on.' },
    ]);
    expect(state).toMatchObject({
      chosen: 't-fin',
      busy: false,
      problem: 'You can share with a team you are on.',
    });
  });

  it('says what a team was given', () => {
    expect(shareAbility('space', shared)).toBe('4 people · can edit');
    expect(shareAbility('chat', { ...shared, access: 'viewer', members: 1 })).toBe('1 person');
    expect(shareAbility('agent', { ...shared, access: 'ask' })).toBe('4 people · can ask');
  });

  it('reads the server’s answer, ignoring what is not a row', () => {
    expect(loadedFrom({ shares: [shared, 7], teams: [finance] })).toEqual({
      shares: [shared],
      teams: [finance],
    });
    expect(loadedFrom(null)).toEqual({ shares: [], teams: [] });
  });
});
