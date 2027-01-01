import {
  askAfter,
  chatSuggestionsReducer,
  initChatSuggestions,
  shownSuggestions,
} from './chat-suggestions.model';

const atRest = { enabled: true, running: false, lastMessageId: 'reply-1' };

describe('a chat’s suggested prompts', () => {
  it('kept for the last reply are shown on opening, and nothing is asked', () => {
    const state = initChatSuggestions({ lastMessageId: 'reply-1', kept: ['Why?'] });
    expect(shownSuggestions(state, atRest)).toEqual(['Why?']);
    expect(askAfter(state, atRest)).toBeNull();
  });

  it('a kept set with nothing in it is not asked for again', () => {
    const state = initChatSuggestions({ lastMessageId: 'reply-1', kept: [] });
    expect(shownSuggestions(state, atRest)).toEqual([]);
    expect(askAfter(state, atRest)).toBeNull();
  });

  it('with none kept, are asked for once and shown when they arrive', () => {
    const opened = initChatSuggestions({ lastMessageId: 'reply-1', kept: null });
    expect(askAfter(opened, atRest)).toBe('reply-1');
    const state = chatSuggestionsReducer(opened, {
      type: 'answered',
      after: 'reply-1',
      prompts: ['Why?'],
    });
    expect(shownSuggestions(state, atRest)).toEqual(['Why?']);
    expect(askAfter(state, atRest)).toBeNull();
  });

  it('go while a reply runs, and are asked for anew after it', () => {
    const state = initChatSuggestions({ lastMessageId: 'reply-1', kept: ['Why?'] });
    const replying = { ...atRest, running: true, lastMessageId: 'reply-2' };
    expect(shownSuggestions(state, replying)).toEqual([]);
    expect(askAfter(state, replying)).toBeNull();
    const replied = { ...replying, running: false };
    expect(shownSuggestions(state, replied)).toEqual([]);
    expect(askAfter(state, replied)).toBe('reply-2');
  });

  it('are neither asked for nor shown in an empty chat, or to someone who cannot write in it', () => {
    const empty = { ...atRest, lastMessageId: null };
    const none = initChatSuggestions({ lastMessageId: null, kept: null });
    expect(askAfter(none, empty)).toBeNull();
    expect(shownSuggestions(none, empty)).toEqual([]);
    expect(askAfter(none, { ...atRest, enabled: false })).toBeNull();
  });
});
