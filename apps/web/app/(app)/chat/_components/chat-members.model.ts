/**
 * The bots in a chat, with no React: the faces in the chat's header, the
 * "In this chat" dialog that lists them and takes one out, and its list
 * of the person's other bots to add (lib/chat/agent-asks.ts). A bot in
 * the chat is one the chat may hand work to without asking again; adding
 * one here is the same as saying yes when the chat offers it.
 *
 * It also says when a chat is a conversation WITH one bot — the chat a
 * bot's "Message" button opens — so the composer keeps addressing it.
 *
 * chat-members.tsx renders from this and makes the calls. Tested in
 * chat-members.model.test.ts.
 */

import { orderAskable, type AskableAgent, type ChatMember } from '@/lib/chat/agent-ask-view';

/** How many faces the header shows before "+2". */
export const FACE_LIMIT = 3;

export interface ChatMembersState {
  /** The bots in the chat; null until loaded. */
  members: ChatMember[] | null;
  /** The bots the person could add; null until the dialog asked for them. */
  askable: AskableAgent[] | null;
  open: boolean;
  /** What the person typed to narrow the bots to add. */
  query: string;
  /** The bot being added or taken out, while the server answers. */
  busy: string | null;
  /** Why the last change did not happen, in the server's words. */
  error: string | null;
}

export type ChatMembersAction =
  | { type: 'loaded'; members: ChatMember[] }
  | { type: 'opened' }
  | { type: 'closed' }
  | { type: 'askableLoaded'; agents: AskableAgent[] }
  | { type: 'queryChanged'; query: string }
  /** Add or Remove was pressed for this bot. */
  | { type: 'started'; agentId: string }
  /** The server made the change and answered with the chat's bots. */
  | { type: 'changed'; members: ChatMember[] }
  | { type: 'refused'; message: string };

export const initialChatMembers: ChatMembersState = {
  members: null,
  askable: null,
  open: false,
  query: '',
  busy: null,
  error: null,
};

export function chatMembersReducer(
  state: ChatMembersState,
  action: ChatMembersAction
): ChatMembersState {
  switch (action.type) {
    case 'loaded':
      return { ...state, members: action.members };
    case 'opened':
      return { ...state, open: true, query: '', error: null };
    case 'closed':
      return { ...state, open: false, busy: null, error: null };
    case 'askableLoaded':
      return { ...state, askable: action.agents };
    case 'queryChanged':
      return { ...state, query: action.query };
    case 'started':
      return state.busy ? state : { ...state, busy: action.agentId, error: null };
    case 'changed':
      return { ...state, members: action.members, busy: null, error: null };
    case 'refused':
      // The list stays as it was: nothing was added or taken out.
      return { ...state, busy: null, error: action.message };
  }
}

/** The header's faces: the first few bots, and how many more there are. */
export function facesOf(members: readonly ChatMember[] | null): {
  shown: ChatMember[];
  more: number;
} {
  const all = members ?? [];
  return { shown: all.slice(0, FACE_LIMIT), more: Math.max(0, all.length - FACE_LIMIT) };
}

/** What the header's button says to a screen reader and on hover. */
export function membersLabel(members: readonly ChatMember[] | null): string {
  const all = members ?? [];
  if (all.length === 0) return 'Add a bot to this chat';
  const names = all.map((member) => member.name);
  const listed =
    names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return `In this chat: ${listed}. Add or remove bots`;
}

/** The bots the dialog offers to add: the person's bots not yet in the chat, narrowed by what they typed. */
export function addOptions(state: ChatMembersState): AskableAgent[] {
  if (!state.askable) return [];
  const here = new Set((state.members ?? []).map((member) => member.agentId));
  return orderAskable(
    state.askable.filter((agent) => !here.has(agent.id)),
    state.query
  );
}

/** What the "add" half of the dialog says when it has no rows. */
export function addEmptyLine(state: ChatMembersState): string | null {
  if (state.askable === null) return 'Loading your bots…';
  if (addOptions(state).length > 0) return null;
  if (state.query.trim()) return `No bot matches “${state.query.trim()}”.`;
  return state.askable.length === 0
    ? 'You have no bots to add yet.'
    : 'Every bot you can ask is already in this chat.';
}

/**
 * The bot this chat is a conversation with, if it is one: the only bot in
 * it, and the one its first message was written to (`@Name …`, as a bot's
 * Message button and the composer's chip send it). Such a chat keeps
 * addressing that bot. A chat that merely asked a bot something along the
 * way is not one: its messages go to the chat itself unless addressed.
 */
export function directWith(
  members: readonly ChatMember[] | null,
  firstPrompt: string | null
): ChatMember | null {
  if (!members || members.length !== 1 || firstPrompt === null) return null;
  const [only] = members;
  if (!only.canAsk) return null;
  return firstPrompt.trimStart().startsWith(`@${only.name}`) ? only : null;
}

/** A chat's bot as the composer addresses one. */
export function askableOf(member: ChatMember): AskableAgent {
  return {
    id: member.agentId,
    name: member.name,
    description: member.description,
    ownerName: member.ownerName === 'You' ? null : member.ownerName,
    onTeam: false,
    inChat: true,
  };
}
