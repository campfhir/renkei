/**
 * The Chat tab of a project: the person's own conversations with the
 * project's assistant, newest first. A chat is its asker's alone; what
 * is raised from one shows to the team under Asks.
 */

export interface ProjectChat {
  id: string;
  title: string | null;
  updatedAt: string;
}

export interface ChatsState {
  /** Null until they are read. */
  chats: ProjectChat[] | null;
}

export type ChatsAction = { type: 'loaded'; chats: ProjectChat[] };

export const initChats = (): ChatsState => ({ chats: null });

export function chatsReducer(state: ChatsState, action: ChatsAction): ChatsState {
  switch (action.type) {
    case 'loaded':
      return { chats: action.chats };
  }
}

/** What a conversation is listed as: its title, once it has one. */
export const chatTitle = (chat: ProjectChat): string => chat.title?.trim() || 'Untitled';

/** What the box asks for, by whether the person works on the project or reads along. */
export const chatPlaceholder = (readsAlong: boolean): string =>
  readsAlong ? 'Ask about this project, or ask for something' : 'Ask about this project';
