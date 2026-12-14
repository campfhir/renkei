import type { AskableAgent, SpaceTeamMember } from '@/lib/chat/agent-ask-view';
import {
  addableAgents,
  emptyTeamText,
  grantSwitches,
  grantsAfter,
  initialSpaceTeam,
  memberNote,
  spaceTeamReducer,
  type SpaceTeamAction,
} from './space-team.model';

const member = (agentId: string, name: string, patch: Partial<SpaceTeamMember> = {}) => ({
  agentId,
  name,
  description: null,
  ownerName: 'You',
  canAsk: true,
  mayWrite: false,
  mayUseGit: false,
  ...patch,
});
const askable = (id: string, name: string): AskableAgent => ({
  id,
  name,
  description: null,
  ownerName: null,
  onTeam: false,
  inChat: false,
});

const fold = (actions: SpaceTeamAction[]) => actions.reduce(spaceTeamReducer, initialSpaceTeam);

describe('a chat space’s team', () => {
  it('the picker offers only bots not already on the team', () => {
    const state = fold([
      { type: 'teamLoaded', team: [member('a1', 'Triage')] },
      { type: 'pickerToggled' },
      { type: 'candidatesLoaded', agents: [askable('a1', 'Triage'), askable('a2', 'Billing')] },
    ]);
    expect(addableAgents(state).map((a) => a.name)).toEqual(['Billing']);
  });

  it('adding a bot shows the new team and closes the picker', () => {
    const state = fold([
      { type: 'teamLoaded', team: [] },
      { type: 'pickerToggled' },
      { type: 'changePressed', agentId: 'a2' },
      { type: 'changed', team: [member('a2', 'Billing')] },
    ]);
    expect(state.team?.map((m) => m.name)).toEqual(['Billing']);
    expect(state.picking).toBe(false);
    expect(state.busy).toBeNull();
  });

  it('taking a bot off leaves the picker as it was', () => {
    const state = fold([
      { type: 'teamLoaded', team: [member('a1', 'Triage')] },
      { type: 'changePressed', agentId: 'a1' },
      { type: 'changed', team: [] },
    ]);
    expect(state.team).toEqual([]);
    expect(state.picking).toBe(false);
  });

  it('a refused change keeps the team and says why', () => {
    const state = fold([
      { type: 'teamLoaded', team: [member('a1', 'Triage')] },
      { type: 'changePressed', agentId: 'a2' },
      { type: 'refused', message: 'Billing is already on this team.' },
    ]);
    expect(state.team).toHaveLength(1);
    expect(state.error).toBe('Billing is already on this team.');
    expect(state.busy).toBeNull();
  });

  it('a member says whose bot it is, and when the viewer cannot ask it', () => {
    expect(memberNote(member('a1', 'Triage'))).toBe('Your bot');
    expect(memberNote(member('a2', 'Billing', { ownerName: 'Ada', canAsk: false }))).toBe(
      'Ada’s bot · not shared with you, so you can’t ask it'
    );
  });

  it('an empty team tells an editor what a team is for', () => {
    expect(emptyTeamText(true)).toContain('type @ in a chat');
    expect(emptyTeamText(false)).toBe('No bots are on this space’s team yet.');
  });

  it('in a code space a bot starts with reading only: both switches off', () => {
    expect(grantSwitches(member('a1', 'Triage')).map((each) => [each.title, each.on])).toEqual([
      ['Change files and run commands', false],
      ['Use git and the repository’s host', false],
    ]);
  });

  it('a press on one switch sends both grants, the other as it was', () => {
    const triage = member('a1', 'Triage', { mayUseGit: true });
    expect(grantsAfter(triage, 'mayWrite', true)).toEqual({ mayWrite: true, mayUseGit: true });
    expect(grantsAfter(triage, 'mayUseGit', false)).toEqual({ mayWrite: false, mayUseGit: false });
  });

  it('the switch shows what the server answered, and a refusal leaves it as it was', () => {
    const granted = fold([
      { type: 'teamLoaded', team: [member('a1', 'Triage')] },
      { type: 'changePressed', agentId: 'a1' },
      { type: 'changed', team: [member('a1', 'Triage', { mayWrite: true })] },
    ]);
    expect(grantSwitches(granted.team![0]!)[0]!.on).toBe(true);
    const refused = fold([
      { type: 'teamLoaded', team: [member('a1', 'Triage')] },
      { type: 'changePressed', agentId: 'a1' },
      { type: 'refused', message: 'Not on this team' },
    ]);
    expect(grantSwitches(refused.team![0]!)[0]!.on).toBe(false);
    expect(refused.error).toBe('Not on this team');
  });

  it('an empty code space team says what a bot may do there', () => {
    expect(emptyTeamText(true, 'code')).toContain('always reads the files');
  });
});
