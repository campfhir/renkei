/**
 * A chat space's team, with no React (space-team-card.tsx): the
 * agents the space's chats offer first when someone hands a task to an
 * agent (lib/chat/agent-asks.ts). Who is on it, adding one of your own
 * agents (or one shared with you), taking one off, and what a refusal
 * leaves on screen. In a code space a bot on the team always reads the
 * files; two switches per bot say whether it may also change them, and
 * whether it may use git and the repository's host. Tested in
 * space-team.model.test.ts.
 */

import type { AskableAgent, SpaceTeamMember } from '@/lib/chat/agent-ask-view';

export interface SpaceTeamState {
  /** Null until loaded. */
  team: SpaceTeamMember[] | null;
  /** The agents the viewer could add; null until the picker first opens and loads. */
  candidates: AskableAgent[] | null;
  picking: boolean;
  /** The agent being added or taken off, while its request is out. */
  busy: string | null;
  error: string | null;
}

export type SpaceTeamAction =
  | { type: 'teamLoaded'; team: SpaceTeamMember[] }
  | { type: 'candidatesLoaded'; agents: AskableAgent[] }
  | { type: 'pickerToggled' }
  | { type: 'changePressed'; agentId: string }
  /** The server's answer to an add or a removal: the team as it now stands. */
  | { type: 'changed'; team: SpaceTeamMember[] }
  | { type: 'refused'; message: string };

export const initialSpaceTeam: SpaceTeamState = {
  team: null,
  candidates: null,
  picking: false,
  busy: null,
  error: null,
};

export function spaceTeamReducer(state: SpaceTeamState, action: SpaceTeamAction): SpaceTeamState {
  switch (action.type) {
    case 'teamLoaded':
      return { ...state, team: action.team };
    case 'candidatesLoaded':
      return { ...state, candidates: action.agents };
    case 'pickerToggled':
      return { ...state, picking: !state.picking, error: null };
    case 'changePressed':
      return { ...state, busy: action.agentId, error: null };
    case 'changed':
      // An agent added closes the picker; a removal leaves it as it was.
      return {
        ...state,
        team: action.team,
        busy: null,
        picking: state.picking && !action.team.some((m) => m.agentId === state.busy),
      };
    case 'refused':
      return { ...state, busy: null, error: action.message };
  }
}

/** The agents the picker offers: the viewer's askable agents not already on the team. */
export function addableAgents(state: SpaceTeamState): AskableAgent[] {
  if (!state.candidates) return [];
  const onTeam = new Set((state.team ?? []).map((member) => member.agentId));
  return state.candidates.filter((agent) => !onTeam.has(agent.id));
}

/** The line under a member's name: whose it is, and whether this viewer can ask it. */
export function memberNote(member: SpaceTeamMember): string {
  const whose = member.ownerName === 'You' ? 'Your bot' : `${member.ownerName}’s bot`;
  return member.canAsk ? whose : `${whose} · not shared with you, so you can’t ask it`;
}

export type TeamGrant = 'mayWrite' | 'mayUseGit';

export interface GrantSwitch {
  grant: TeamGrant;
  /** What the switch is called beside the bot. */
  title: string;
  /** For a screen reader: the switch and whose it is. */
  label: string;
  on: boolean;
}

/** The two things a code space may let a bot do beyond reading. */
export function grantSwitches(member: SpaceTeamMember): GrantSwitch[] {
  return [
    {
      grant: 'mayWrite',
      title: 'Change files and run commands',
      label: `${member.name} may change files and run commands`,
      on: member.mayWrite,
    },
    {
      grant: 'mayUseGit',
      title: 'Use git and the repository’s host',
      label: `${member.name} may use git and the repository’s host`,
      on: member.mayUseGit,
    },
  ];
}

/** What a press on one switch sends: both grants, with that one as asked. */
export function grantsAfter(
  member: SpaceTeamMember,
  grant: TeamGrant,
  on: boolean
): { mayWrite: boolean; mayUseGit: boolean } {
  return { mayWrite: member.mayWrite, mayUseGit: member.mayUseGit, [grant]: on };
}

/** What the card says while the team is empty. */
export function emptyTeamText(canEdit: boolean, kind: 'chat' | 'code' = 'chat'): string {
  if (kind === 'code') {
    return canEdit
      ? 'Add the bots that work on this code. Type @ in one of its chats to hand a bot a task. A bot always reads the files; you decide here whether it may change them and whether it may use git.'
      : 'No bots are on this space’s team yet.';
  }
  return canEdit
    ? 'Add the bots that work on this space. Its chats offer them first: type @ in a chat, or let the chat suggest one, and the bot takes the task and replies in the chat.'
    : 'No bots are on this space’s team yet.';
}
