/**
 * why: the pick is a chip over the box ("To Triage ×"), not text in it, so
 * editing the message never half-deletes a name. On Send the message goes
 * out as `@Triage …`, so the person's bubble and the chat's history both
 * read who it was for.
 */

import { orderAskable, type AskableAgent } from '@/lib/chat/agent-ask-view';

export const MENTION_LIMIT = 8;

interface Mention {
  start: number;
  /** invariant: what follows the `@`, up to the caret. */
  query: string;
  /** why: the caret, so a pick knows where the query ends. */
  end: number;
}

export interface AgentMentionState {
  /** invariant: null until loaded. */
  agents: AskableAgent[] | null;
  /** invariant: null means the chat itself. */
  addressee: AskableAgent | null;

  mention: Mention | null;
  /** invariant: the list opened from the button, with no `@` typed. */
  browsing: boolean;
  /** invariant: the `@` Escape put away: nothing shows for it until the caret leaves it. */
  dismissedStart: number | null;

  active: number;
  /**
   * invariant: the person took the chip off: in a chat that is a
   * conversation with one bot, the next messages go to the chat itself
   * until they pick a bot again.
   */
  optedOut: boolean;
}

export type AgentMentionAction =
  | { type: 'agentsLoaded'; agents: AskableAgent[] }
  | { type: 'caretMoved'; text: string; caret: number }
  | { type: 'browseToggled' }
  | { type: 'moved'; by: 1 | -1 }
  | { type: 'dismissed' }
  | { type: 'picked'; agent: AskableAgent }
  /** invariant: addressed from elsewhere, such as "Reply" on an agent's card in the thread. */
  | { type: 'addressed'; agent: AskableAgent }
  /**
   * invariant: the chat is a conversation with this bot
   * (chat-members.model.ts's directWith): the message is for it unless the
   * person said otherwise.
   */
  | { type: 'conversationWith'; agent: AskableAgent }
  | { type: 'cleared' }
  /** invariant: once the message went out, the next one is for the chat again. */
  | { type: 'sent' };

export const initialAgentMention: AgentMentionState = {
  agents: null,
  addressee: null,
  mention: null,
  browsing: false,
  dismissedStart: null,
  active: 0,
  optedOut: false,
};

/** invariant: an `@` counts only at a word's start, with no space since. */
export function mentionAt(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1] ?? '')) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, query, end: caret };
}

const sameMention = (a: Mention | null, b: Mention | null) =>
  a === b ||
  (a !== null && b !== null && a.start === b.start && a.end === b.end && a.query === b.query);

export function agentMentionReducer(
  state: AgentMentionState,
  action: AgentMentionAction
): AgentMentionState {
  switch (action.type) {
    case 'agentsLoaded':
      return {
        ...state,
        agents: action.agents,
        // invariant: an addressee no longer offered (unshared, turned off) is dropped.
        addressee:
          state.addressee && action.agents.some((agent) => agent.id === state.addressee?.id)
            ? state.addressee
            : null,
      };
    case 'caretMoved': {
      const mention = mentionAt(action.text, action.caret);
      if (sameMention(mention, state.mention)) return state;
      return {
        ...state,
        mention,
        // invariant: an `@` typed takes over from the button's list.
        browsing: mention ? false : state.browsing,
        dismissedStart:
          mention && state.dismissedStart === mention.start ? state.dismissedStart : null,
        active: 0,
      };
    }
    case 'browseToggled':
      return { ...state, browsing: !state.browsing, mention: null, active: 0 };
    case 'moved': {
      const count = mentionOptions(state).length;
      if (count === 0) return state;
      return { ...state, active: (state.active + action.by + count) % count };
    }
    case 'dismissed':
      return {
        ...state,
        browsing: false,
        dismissedStart: state.mention ? state.mention.start : state.dismissedStart,
      };
    case 'picked':
    case 'addressed':
      return {
        ...state,
        addressee: action.agent,
        mention: null,
        browsing: false,
        dismissedStart: null,
        active: 0,
        optedOut: false,
      };
    case 'conversationWith':
      // invariant: never over the person's own choice: someone they picked, or nobody.
      return state.addressee || state.optedOut ? state : { ...state, addressee: action.agent };
    case 'cleared':
      return { ...state, addressee: null, optedOut: true };
    case 'sent':
      return { ...state, addressee: null, mention: null, browsing: false, active: 0 };
  }
}

export function mentionOptions(state: AgentMentionState): AskableAgent[] {
  if (!state.agents) return [];
  const query = state.mention?.query ?? '';
  return orderAskable(state.agents, query).slice(0, MENTION_LIMIT);
}

/** invariant: never up for a person with no agent to ask: `@` stays an ordinary character. */
export function mentionOpen(state: AgentMentionState): boolean {
  if (!state.agents || state.agents.length === 0) return false;
  if (state.browsing) return true;
  return state.mention !== null && state.dismissedStart !== state.mention.start;
}

export function activeOption(state: AgentMentionState): AskableAgent | null {
  if (!mentionOpen(state)) return null;
  const options = mentionOptions(state);
  return options[state.active] ?? options[0] ?? null;
}

/** why: the `@query` the person typed goes, because the chip says it. */
export function textAfterPick(
  text: string,
  mention: Mention | null
): { text: string; caret: number | null } {
  if (!mention) return { text, caret: null };
  const after = text.slice(mention.end).replace(/^ /, '');
  return { text: text.slice(0, mention.start) + after, caret: mention.start };
}

export function addressedText(text: string, addressee: AskableAgent | null): string {
  if (!addressee) return text;
  const tag = `@${addressee.name}`;
  return text.trimStart().startsWith(tag) ? text : `${tag} ${text.trimStart()}`;
}

export function addresseeChip(addressee: AskableAgent): { label: string; clear: string } {
  return { label: `To ${addressee.name}`, clear: `Send to the chat instead of ${addressee.name}` };
}

export function mentionHint(state: AgentMentionState): string | null {
  if (state.addressee) return `Message ${state.addressee.name}…`;
  if (state.agents && state.agents.length > 0) return 'Type @ to ask one of your bots';
  return null;
}

export function optionNote(agent: AskableAgent): string | null {
  const whose = agent.ownerName ? `${agent.ownerName}’s bot` : null;
  const here = agent.inChat ? 'In this chat' : null;
  const team = agent.onTeam ? 'On this space’s team' : null;
  const parts = [here, team, whose, agent.description].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export const HINT_LIMIT = 4;

export function emptyChatAgents(
  agents: readonly AskableAgent[] | null
): { kind: 'loading' } | { kind: 'none' } | { kind: 'some'; shown: AskableAgent[]; more: number } {
  if (agents === null) return { kind: 'loading' };
  if (agents.length === 0) return { kind: 'none' };
  const ordered = orderAskable(agents);
  return {
    kind: 'some',
    shown: ordered.slice(0, HINT_LIMIT),
    more: Math.max(0, ordered.length - HINT_LIMIT),
  };
}
