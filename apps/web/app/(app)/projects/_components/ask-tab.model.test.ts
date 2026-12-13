import {
  askCalls,
  askLists,
  askReducer,
  canAsk,
  chatTitle,
  initAsk,
  keptLine,
  type AskAction,
  type AskChat,
} from './ask-tab.model';

const after = (...actions: AskAction[]) => actions.reduce(askReducer, initAsk());

const chat = (id: string, ownerSubject: string, extra: Partial<AskChat> = {}): AskChat => ({
  id,
  title: null,
  ownerSubject,
  temporary: false,
  updatedAt: '2026-12-13T10:00:00.000Z',
  ...extra,
});

describe('asking about a project', () => {
  it('asks nothing until something is typed', () => {
    expect(canAsk(initAsk())).toBe(false);
    expect(canAsk(after({ type: 'typed', question: '   ' }))).toBe(false);
    expect(askCalls(initAsk(), 'p1')).toBeNull();
  });

  it('starts a kept conversation about the project with the question as its first message', () => {
    const state = after({ type: 'typed', question: ' When does design finish? ' });
    expect(askCalls(state, 'p1')).toEqual({
      chat: { projectId: 'p1', temporary: false },
      turn: { text: 'When does design finish?' },
    });
  });

  it('asks a quick question as one that is not kept', () => {
    const state = after(
      { type: 'typed', question: 'Who signs off?' },
      { type: 'quickSet', quick: true }
    );
    expect(askCalls(state, 'p1')?.chat).toEqual({ projectId: 'p1', temporary: true });
  });

  it('says who will read what is asked', () => {
    expect(keptLine(initAsk(), false)).toBe('Kept: you and the project manager can read it later.');
    expect(keptLine(initAsk(), true)).toBe('Kept under your conversations here.');
    expect(keptLine(after({ type: 'quickSet', quick: true }), false)).toBe(
      'Not kept: only you see this, and it is cleared after a day.'
    );
  });

  it('cannot be sent twice, and a failure keeps what was typed', () => {
    const sending = after({ type: 'typed', question: 'Why?' }, { type: 'sent' });
    expect(canAsk(sending)).toBe(false);
    const failed = askReducer(sending, { type: 'failed', error: 'No model is set up.' });
    expect(failed).toMatchObject({ question: 'Why?', error: 'No model is set up.' });
    expect(canAsk(failed)).toBe(true);
  });

  it('lists the person’s own conversations apart from what others asked', () => {
    const state = after({
      type: 'loaded',
      chats: [chat('a', 'me'), chat('b', 'grace'), chat('c', 'me', { temporary: true })],
    });
    const lists = askLists(state, 'me');
    expect(lists.mine.map((item) => item.id)).toEqual(['a', 'c']);
    expect(lists.theirs.map((item) => item.id)).toEqual(['b']);
  });

  it('names a conversation by its title, or by what kind it is', () => {
    expect(chatTitle(chat('a', 'me', { title: 'Design dates' }))).toBe('Design dates');
    expect(chatTitle(chat('a', 'me'))).toBe('Conversation');
    expect(chatTitle(chat('a', 'me', { temporary: true }))).toBe('Quick question');
  });
});
