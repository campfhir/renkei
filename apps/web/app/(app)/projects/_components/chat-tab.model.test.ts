import { chatPlaceholder, chatsReducer, chatTitle, initChats } from './chat-tab.model';

describe('a project’s Chat tab', () => {
  it('has no list until the person’s chats are read', () => {
    expect(initChats().chats).toBeNull();
    const chats = [{ id: 'c1', title: 'Launch date', updatedAt: '2026-12-10T10:00:00.000Z' }];
    expect(chatsReducer(initChats(), { type: 'loaded', chats }).chats).toEqual(chats);
  });

  it('lists a chat by its title, and one without as Untitled', () => {
    expect(chatTitle({ id: 'c1', title: ' Launch date ', updatedAt: '' })).toBe('Launch date');
    expect(chatTitle({ id: 'c1', title: null, updatedAt: '' })).toBe('Untitled');
  });

  it('invites someone reading along to ask for things too', () => {
    expect(chatPlaceholder(true)).toBe('Ask about this project, or ask for something');
    expect(chatPlaceholder(false)).toBe('Ask about this project');
  });
});
