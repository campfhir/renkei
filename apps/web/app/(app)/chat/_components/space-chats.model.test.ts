/**
 * A space page's Chats tab (space-chats.model.ts): the Open / Archived
 * filter and the tokens the listed chats spent; and renaming a chat from
 * its row. Only the owner's own chats offer it; the dialog opens on the
 * name the row shows; Rename saves the trimmed name, or just closes when
 * it is unchanged; a refusal keeps what was typed and says why; and the
 * new name shows at once, until the page's own list says it too. The
 * press itself is space-chat-rename.spec.ts's.
 */

import {
  initSpaceChats,
  renameRequest,
  shownChats,
  spaceChatsReducer,
  spendOf,
  titleOf,
  type SpaceChatRow,
  type SpaceChatsAction,
  type SpaceChatsState,
} from './space-chats.model';

const MINE: SpaceChatRow = { id: 'chat-1', title: 'Budget review', via: 'owner' };
const UNTITLED: SpaceChatRow = { id: 'chat-2', title: null, via: 'owner' };
const THEIRS: SpaceChatRow = { id: 'chat-3', title: 'Their chat', via: 'space' };

const fold = (actions: SpaceChatsAction[], from: SpaceChatsState = initSpaceChats()) =>
  actions.reduce(spaceChatsReducer, from);

describe('renaming a chat from the space’s Chats tab', () => {
  it('opens on the name the row shows, for the owner', () => {
    expect(fold([{ type: 'rename-open', chat: MINE }]).renaming).toEqual({
      chatId: MINE.id,
      draft: 'Budget review',
      saving: false,
      error: null,
    });
    expect(fold([{ type: 'rename-open', chat: UNTITLED }]).renaming?.draft).toBe('');
  });

  it('does not open on someone else’s chat in the space', () => {
    expect(fold([{ type: 'rename-open', chat: THEIRS }]).renaming).toBeNull();
  });

  it('saves the new name trimmed', () => {
    const state = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: '  Q3 budget  ' },
    ]);
    expect(renameRequest(state, MINE)).toEqual({ kind: 'save', title: 'Q3 budget' });
  });

  it('closes without a request when the name is the same', () => {
    const state = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: 'Budget review ' },
    ]);
    expect(renameRequest(state, MINE)).toEqual({ kind: 'close' });
  });

  it('an emptied name clears it, so the chat reads "New chat" again', () => {
    const state = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: '   ' },
    ]);
    expect(renameRequest(state, MINE)).toEqual({ kind: 'save', title: null });
    const untitled = fold([{ type: 'rename-open', chat: UNTITLED }]);
    expect(renameRequest(untitled, UNTITLED)).toEqual({ kind: 'close' });
  });

  it('does not send twice while a save is on its way, nor close under it', () => {
    const state = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: 'Q3 budget' },
      { type: 'rename-sent' },
    ]);
    expect(renameRequest(state, MINE)).toEqual({ kind: 'ignore' });
    expect(fold([{ type: 'rename-cancel' }], state).renaming?.saving).toBe(true);
  });

  it('a refused rename keeps what was typed and says why', () => {
    const state = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: 'Q3 budget' },
      { type: 'rename-sent' },
      { type: 'rename-failed', error: 'Chat not found' },
    ]);
    expect(state.renaming).toEqual({
      chatId: MINE.id,
      draft: 'Q3 budget',
      saving: false,
      error: 'Chat not found',
    });
    expect(titleOf(state, MINE)).toBe('Budget review');
  });

  it('shows the new name at once, and the list’s once the page has it', () => {
    const saved = fold([
      { type: 'rename-open', chat: MINE },
      { type: 'rename-type', draft: 'Q3 budget' },
      { type: 'rename-sent' },
      { type: 'rename-saved', chatId: MINE.id, title: 'Q3 budget' },
    ]);
    expect(saved.renaming).toBeNull();
    expect(titleOf(saved, MINE)).toBe('Q3 budget');
    // The page has not read the list again yet: the new name stays.
    const stale = fold([{ type: 'listed', chats: [MINE] }], saved);
    expect(titleOf(stale, MINE)).toBe('Q3 budget');
    // It has: the list's own name is shown from here on, whatever it becomes.
    const caughtUp = fold([{ type: 'listed', chats: [{ ...MINE, title: 'Q3 budget' }] }], saved);
    expect(caughtUp.renamed).toEqual({});
    expect(titleOf(caughtUp, { ...MINE, title: 'Renamed in the sidebar' })).toBe(
      'Renamed in the sidebar'
    );
  });

  it('reopens on the saved name, not the list’s older one', () => {
    const state = fold([
      { type: 'rename-saved', chatId: MINE.id, title: 'Q3 budget' },
      { type: 'rename-open', chat: MINE },
    ]);
    expect(state.renaming?.draft).toBe('Q3 budget');
  });

  it('Show more lists every chat, and Show fewer the recent ones again', () => {
    expect(fold([{ type: 'toggle-all' }]).showAll).toBe(true);
    expect(fold([{ type: 'toggle-all' }, { type: 'toggle-all' }]).showAll).toBe(false);
  });
});

describe('the Chats tab’s Open and Archived filter', () => {
  const OLD: SpaceChatRow = { id: 'chat-9', title: 'Last year’s plan', via: 'owner' };
  const lists = { open: [MINE, THEIRS], archived: [OLD] };
  const usage = {
    'chat-1': { inputTokens: 1_000, outputTokens: 200 },
    'chat-3': { inputTokens: 50, outputTokens: 10 },
    'chat-9': { inputTokens: 7_000, outputTokens: 900 },
  };

  it('lists the open chats until Archived is picked, then only the archived ones', () => {
    expect(shownChats(initSpaceChats(), lists)).toEqual([MINE, THEIRS]);
    expect(shownChats(fold([{ type: 'show', shown: 'archived' }]), lists)).toEqual([OLD]);
    const back = fold([
      { type: 'show', shown: 'archived' },
      { type: 'show', shown: 'open' },
    ]);
    expect(shownChats(back, lists)).toEqual([MINE, THEIRS]);
  });

  it('the token total is the listed chats’ own, so it follows the filter', () => {
    expect(spendOf(shownChats(initSpaceChats(), lists), usage)).toEqual({
      inputTokens: 1_050,
      outputTokens: 210,
    });
    const archived = fold([{ type: 'show', shown: 'archived' }]);
    expect(spendOf(shownChats(archived, lists), usage)).toEqual({
      inputTokens: 7_000,
      outputTokens: 900,
    });
  });

  it('a chat with no spend, or no usage read at all, adds nothing', () => {
    expect(spendOf([UNTITLED], usage)).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(spendOf([MINE], null)).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it('switching lists starts the other from its newest, not every chat', () => {
    const state = fold([{ type: 'toggle-all' }, { type: 'show', shown: 'archived' }]);
    expect(state.showAll).toBe(false);
  });
});
