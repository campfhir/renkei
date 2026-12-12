import type { AskableAgent, ChatMember } from '@/lib/chat/agent-ask-view';
import {
  addEmptyLine,
  addOptions,
  askableOf,
  chatMembersReducer,
  directWith,
  facesOf,
  initialChatMembers,
  membersLabel,
  type ChatMembersAction,
} from './chat-members.model';

const member = (agentId: string, name: string, patch: Partial<ChatMember> = {}): ChatMember => ({
  agentId,
  name,
  description: null,
  ownerName: 'You',
  canAsk: true,
  addedAt: '2026-12-01T10:00:00.000Z',
  ...patch,
});

const bot = (id: string, name: string, patch: Partial<AskableAgent> = {}): AskableAgent => ({
  id,
  name,
  description: null,
  ownerName: null,
  onTeam: false,
  inChat: false,
  ...patch,
});

const fold = (actions: ChatMembersAction[]) =>
  actions.reduce(chatMembersReducer, initialChatMembers);

describe('the bots in a chat', () => {
  it('the header shows the first three faces and counts the rest', () => {
    const members = ['a', 'b', 'c', 'd', 'e'].map((id) => member(id, `Bot ${id}`));
    const faces = facesOf(members);
    expect(faces.shown.map((shown) => shown.agentId)).toEqual(['a', 'b', 'c']);
    expect(faces.more).toBe(2);
    expect(facesOf(null)).toEqual({ shown: [], more: 0 });
  });

  it('the button says who is in the chat, or that a bot can be added', () => {
    expect(membersLabel([])).toBe('Add a bot to this chat');
    expect(membersLabel([member('a', 'Triage'), member('b', 'Scheduler')])).toBe(
      'In this chat: Triage and Scheduler. Add or remove bots'
    );
    expect(membersLabel(['a', 'b', 'c'].map((id) => member(id, id.toUpperCase())))).toBe(
      'In this chat: A, B and 1 more. Add or remove bots'
    );
  });

  it('the dialog offers the bots that are not in the chat yet, narrowed by what is typed', () => {
    const state = fold([
      { type: 'loaded', members: [member('a', 'Triage')] },
      { type: 'opened' },
      {
        type: 'askableLoaded',
        agents: [bot('a', 'Triage', { inChat: true }), bot('b', 'Scheduler'), bot('c', 'Billing')],
      },
    ]);
    expect(addOptions(state).map((agent) => agent.name)).toEqual(['Billing', 'Scheduler']);
    const narrowed = chatMembersReducer(state, { type: 'queryChanged', query: 'sched' });
    expect(addOptions(narrowed).map((agent) => agent.name)).toEqual(['Scheduler']);
    expect(addEmptyLine(narrowed)).toBeNull();
    expect(addEmptyLine(chatMembersReducer(state, { type: 'queryChanged', query: 'zzz' }))).toBe(
      'No bot matches “zzz”.'
    );
  });

  it('says so when there is nobody left to add, or nobody at all', () => {
    const everyone = fold([
      { type: 'loaded', members: [member('a', 'Triage')] },
      { type: 'askableLoaded', agents: [bot('a', 'Triage', { inChat: true })] },
    ]);
    expect(addEmptyLine(everyone)).toBe('Every bot you can ask is already in this chat.');
    expect(addEmptyLine(fold([{ type: 'askableLoaded', agents: [] }]))).toBe(
      'You have no bots to add yet.'
    );
    expect(addEmptyLine(initialChatMembers)).toBe('Loading your bots…');
  });

  it('adding a bot shows it in the chat once the server says so', () => {
    const state = fold([
      { type: 'loaded', members: [] },
      { type: 'opened' },
      { type: 'started', agentId: 'b' },
    ]);
    expect(state.busy).toBe('b');
    const added = chatMembersReducer(state, {
      type: 'changed',
      members: [member('b', 'Scheduler')],
    });
    expect(added.members?.map((shown) => shown.name)).toEqual(['Scheduler']);
    expect(added.busy).toBeNull();
  });

  it('a second press while one change is on its way does nothing', () => {
    const state = fold([
      { type: 'started', agentId: 'a' },
      { type: 'started', agentId: 'b' },
    ]);
    expect(state.busy).toBe('a');
  });

  it('a refused change leaves the chat’s bots as they were and says why', () => {
    const state = fold([
      { type: 'loaded', members: [member('a', 'Triage')] },
      { type: 'started', agentId: 'a' },
      { type: 'refused', message: 'Only the chat’s owner can change who is in it.' },
    ]);
    expect(state.members?.map((shown) => shown.name)).toEqual(['Triage']);
    expect(state.error).toBe('Only the chat’s owner can change who is in it.');
    expect(state.busy).toBeNull();
  });
});

describe('a chat that is a conversation with one bot', () => {
  const triage = member('a', 'Triage');

  it('is one when the only bot in it is who the first message was written to', () => {
    expect(directWith([triage], '@Triage who owns INC-42?')).toBe(triage);
  });

  it('is not one when the bot was only asked something along the way', () => {
    expect(directWith([triage], 'Summarise this thread')).toBeNull();
  });

  it('is not one with two bots in it, with none, or before a first message', () => {
    expect(directWith([triage, member('b', 'Scheduler')], '@Triage hello')).toBeNull();
    expect(directWith([], '@Triage hello')).toBeNull();
    expect(directWith([triage], null)).toBeNull();
    expect(directWith(null, '@Triage hello')).toBeNull();
  });

  it('is not one when the person can no longer ask that bot', () => {
    expect(directWith([member('a', 'Triage', { canAsk: false })], '@Triage hello')).toBeNull();
  });

  it('addresses the composer to that bot as one of the chat’s own', () => {
    expect(askableOf(member('a', 'Triage', { ownerName: 'Ada' }))).toEqual({
      id: 'a',
      name: 'Triage',
      description: null,
      ownerName: 'Ada',
      onTeam: false,
      inChat: true,
    });
    expect(askableOf(triage).ownerName).toBeNull();
  });
});
